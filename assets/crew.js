// Traveller features: join with the trip code, "who uses this phone", attendance and food orders.
// Data (trips/<id>/...):
//   people/{pid}: {n: name, o: order}            set by coordinators
//   members/{uid}: "<trip code>"                  written once when a phone joins
//   guests/{uid}: "<guest code>"                 a guest phone: may read only the bus location, trail and times
//   claims/{uid}/{pid}: true                      the people who use this phone
//   places/{id}: {n, ts, a, lat, lng}             extra places added on the day (Attendance + the Yatra screen)
//   att/{place}/{pid}: ms                         on the bus at that place (a stop index or a places id)
//   food/{stop}: {sponsor, note, by: ms, items: {id: {n, o}}}
//   contacts/{stop}: {note, list: [{n: name, p: phone, e: email}]}   temple contacts, coordinators only
//   settings: {sos, bus: false = off for everyone, log/{sos|bus}: {n: who, ts}}   master switches
//   orders/{stop}/{pid}: {itemId: 1, ...} or {none: 1}
(function () {
  const T = window.TRIP, S = T.stops, N = S.length, Y = window.Yatra, store = Y.store;
  const $ = (id) => document.getElementById(id);
  const esc = (t) => String(t == null ? '' : t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const t12 = (ms) => new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: T.tz });
  const dayT = (ms) => new Date(ms).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZone: T.tz });

  // Last known data is kept on the phone, so the app still opens with no signal at a temple.
  const CACHE = 'yatra-cache-' + store.mode;
  const cache = (() => { try { return JSON.parse(localStorage.getItem(CACHE)) || {}; } catch (e) { return {}; } })();
  const saveCache = () => { try { localStorage.setItem(CACHE, JSON.stringify(cache)); } catch (e) { /* full */ } };

  const st = {
    uid: null, admin: false, member: !!cache.member, visitor: false, joining: false, editingMine: false,
    people: cache.people || {}, mine: cache.mine || [], att: cache.att || {}, food: cache.food || {}, orders: cache.orders || {},
    places: cache.places || {}, progress: Y.normalize(cache.progress), rollStop: null, extra: {},
    profiles: cache.profiles || {}, claimsAll: cache.claimsAll || {}, contacts: cache.contacts || {}, guests: cache.guests || {}, settings: cache.settings || {},
    me: (() => { try { return JSON.parse(localStorage.getItem('yatra-me')); } catch (e) { return null; } })(),
  };
  const listeners = [];
  Y.crew = {
    state: st,
    onChange(f) { listeners.push(f); },
    names: (pids) => pids.map((p) => (st.people[p] ? st.people[p].n : '?')),
    joinHtml: (k) => joinHtml(k),
    checkIn,
    linkFits: (nm, pid, ppl) => linkFits(nm, pid, ppl),
    // the coordinators' master switches: on unless a coordinator turned it off ('sos' or 'bus')
    isOn: (k) => (st.settings || {})[k] !== false,
  };
  function changed() {
    if (Y.setHome) Y.setHome(st.member || st.admin ? (st.info || {}).home : null);
    renderAll(); listeners.forEach((f) => f(st));
  }

  window.addEventListener('yatra:stops', () => changed()); // a stop was renamed

  // ---------- connect ----------
  let onMember = () => {}, lastMember; // undefined until the server has answered
  if (store.mode !== 'off') {
    store.on('progress', (p) => { st.progress = Y.normalize(p); cache.progress = p; saveCache(); changed(); });
    store.on('boardBy', (v) => { st.boardBy = v; changed(); });
    store.ready.then((uid) => {
      st.uid = uid;
      return Promise.all([store.isAdmin(), store.get('guests/' + uid).catch(() => null)]);
    }).then(([admin, guest]) => {
      st.admin = admin;
      st.visitor = guest != null;
      onMember = (v) => {
        const was = lastMember;
        lastMember = v;
        if (st.joining) return; // a code being checked shows here before the server has accepted it
        if (st.visitor && was === null && v != null) Y.toast('A coordinator gave you the swami screens 🙏'); // moved while the app was open
        st.member = v != null || st.admin; // coordinators are members automatically
        cache.member = st.member;
        saveCache();
        Y.setRole(st.admin ? 'admin' : st.member ? 'swami' : st.visitor ? 'visitor' : 'guest');
        if (st.member) { subscribeCrew(); checkProfile(); } else if (st.visitor) checkGuest();
        changed();
      };
      store.on('members/' + st.uid, onMember, () => { st.member = st.admin; Y.setRole(st.admin ? 'admin' : st.visitor ? 'visitor' : 'guest'); if (st.admin) subscribeCrew(); changed(); });
    }).catch((e) => console.warn('sign-in failed', e));
  }
  let subscribed = false;
  function subscribeCrew() {
    if (subscribed) return;
    subscribed = true;
    // right after joining, the server may not have the code yet: a refused read is retried a few times
    const keep = (k, transform, tries = 0) => store.on(k === 'mine' ? 'claims/' + st.uid : k === 'claimsAll' ? 'claims' : k, (v) => {
      st[k] = transform ? transform(v) : v || {};
      cache[k] = st[k];
      saveCache();
      changed();
    }, (e) => {
      if (tries < 5) setTimeout(() => keep(k, transform, tries + 1), 800 * (tries + 1));
      else console.warn('read ' + k, e.message);
    });
    keep('people');
    keep('mine', (v) => Object.keys(v || {}));
    keep('att');
    keep('food');
    keep('places');
    keep('info', (v) => v || null);
    keep('settings');
    if (st.admin) { keep('phones'); keep('profiles'); keep('claimsAll'); keep('contacts'); watchGuests(); } // coordinators only
    keep('orders');
  }

  // Phones that came in with the guest code (st.guests: {uid: true}). A phone whose name wasn't on the traveller list
  // is a guest too, but it used the swami code: it stays under "Name not on the traveller list".
  function watchGuests() {
    let codes = null, joinCode;
    const sort = () => {
      if (!codes || joinCode === undefined) return;
      st.guests = Object.fromEntries(Object.entries(codes).filter(([, c]) => c !== joinCode).map(([uid]) => [uid, true]));
      cache.guests = st.guests;
      saveCache();
      changed();
    };
    store.on('guests', (v) => { codes = v || {}; sort(); }, (e) => console.warn('read guests', e.message));
    store.on('secret/joinCode', (v) => { joinCode = v; sort(); }, () => {});
  }

  const people = () => Object.entries(st.people || {}).filter(([, p]) => p && p.n)
    .sort((a, b) => (a[1].o ?? 0) - (b[1].o ?? 0) || a[1].n.localeCompare(b[1].n));
  const mineValid = () => st.mine.filter((p) => st.people[p]);
  const canEdit = (pid) => st.admin || st.mine.includes(pid);

  // ---------- the traveller's name (asked with the trip code) ----------
  // profiles/{uid} = {f, l, ts}: readable by that phone and by coordinators only.
  const cleanName = (s) => String(s || '').trim().replace(/\s+/g, ' ').slice(0, 30);
  const fullName = (nm) => `${nm.f || ''} ${nm.l || ''}`.trim();
  const ASK = window.ASK_NAMES;
  // a child's first name alone: tried with the family name first
  const kidPid = (nm, ppl) => (nm.k ? Y.matchName(`${nm.k} ${nm.l || ''}`, ppl).sure || Y.matchName(nm.k, ppl).sure : null);

  // Does this link belong to the name typed on that phone (or its child)? Old test links without a fitting name don't count as a login.
  const linkFits = (nm, pid, ppl) => !!(nm && ppl[pid] && (Y.matchName(fullName(nm), { [pid]: ppl[pid] }).list.length
    || (nm.k && Y.matchName(nm.k, { [pid]: ppl[pid] }).list.length)));

  const nameKey = (n) => String(n).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  // The travellers a guest's name could belong to, best match first.
  const fits = (pr) => {
    const ppl = st.people || {}, m = Y.matchName(fullName(pr), ppl);
    return [...new Set([m.sure, ...m.list])].filter((pid) => pid && linkFits(pr, pid, ppl));
  };
  // Coordinators: a swami who came in with the guest code gets the swami screens, without typing anything on that phone.
  // Every phone that gave this name with the guest code is moved.
  async function moveToSwami(k) {
    const uids = Object.keys(st.guests || {}).filter((uid) => {
      const pr = (st.profiles || {})[uid];
      return pr && uid !== st.uid && nameKey(fullName(pr)) === k
        && !Object.keys((st.claimsAll || {})[uid] || {}).some((pid) => linkFits(pr, pid, st.people));
    });
    if (!uids.length) return;
    const pr = st.profiles[uids[0]], typed = fullName(pr);
    const phones = uids.length > 1 ? `${uids.length} phones` : 'phone';
    const pid = await askSheet(`Move “${typed}” to swami`, `Which swami is this? Their ${phones} will open food, roommates, bus alarms and SOS, and can see the traveller names. Choose only if you are sure.`,
      [...fits(pr).map((id) => [id, st.people[id].n]), [null, 'Cancel', 'primary']]);
    if (!pid) return;
    const name = st.people[pid].n;
    try {
      const code = await store.get('secret/joinCode'), up = {}, back = {};
      if (!code) throw new Error('the swami code is not set');
      uids.forEach((uid) => { up[`members/${uid}`] = code; up[`claims/${uid}/${pid}`] = true; back[`members/${uid}`] = null; back[`claims/${uid}/${pid}`] = null; });
      await store.update('', up);
      if (await askSheet('Moved ✓', `“${typed}” is now ${name}. Their ${phones} will change when the app is open and online.`, [[false, 'Done', 'primary'], [true, 'Undo: back to guest']])) {
        await store.update('', back);
        Y.toast(`${typed} is a guest again`);
      }
    } catch (err) { Y.toast('Could not save: ' + err.message); }
  }

  // One question on a sheet; resolves to the value of the button tapped.
  function askSheet(title, text, choices) {
    return new Promise((resolve) => {
      const box = document.createElement('div');
      box.className = 'sheet-wrap';
      box.innerHTML = `<div class="sheet" role="dialog" aria-label="${esc(title)}"><h3>${esc(title)}</h3><p class="small">${esc(text)}</p>
        ${choices.map(([, label, cls], i) => `<button type="button" class="btn ${cls || ''}" data-i="${i}">${esc(label)}</button>`).join('')}</div>`;
      box.onclick = (e) => { const b = e.target.closest('[data-i]'); if (b) { box.remove(); resolve(choices[+b.dataset.i][0]); } };
      document.body.appendChild(box);
    });
  }
  // The person on the traveller list this name belongs to: a pid, or null (not on the list), or undefined (try another spelling).
  // A clear match needs no question; otherwise the swami picks from the names that fit.
  async function findMe(nm, ppl, keepsAccess) {
    const m = Y.matchName(fullName(nm), ppl);
    if (m.sure) return m.sure;
    if (m.list.length) {
      const pick = await askSheet(m.list.length > 1 ? 'Which one is you?' : 'Is this you?', `Names on the traveller list that fit “${fullName(nm)}”:`,
        [...m.list.map((pid) => [pid, ppl[pid].n]), [null, 'None of these', 'ghost']]);
      if (pick) return pick;
    }
    if (keepsAccess) return null;
    return askSheet('Your name is not on the traveller list', `“${fullName(nm)}” was not found. Check the spelling, or ask a coordinator to add you. As a guest you can follow the yatra on the map.`,
      [[undefined, 'Try again', 'primary'], [null, 'Continue as a guest']]);
  }
  async function saveMe(nm, pid, ppl) { // the traveller first, then the name, so a phone never has a name without its traveller
    const v = {}, kid = kidPid(nm, ppl);
    if (pid) v[pid] = true;
    if (kid) v[kid] = true;
    await store.set('claims/' + st.uid, Object.keys(v).length ? v : null);
    await saveName(nm);
    st.mine = Object.keys(v);
    changed();
  }
  async function saveName(nm) {
    const rec = { f: nm.f, l: nm.l || '', ts: Date.now() };
    if (nm.k) rec.k = nm.k;
    await store.set('profiles/' + st.uid, rec);
    st.me = { f: nm.f, l: nm.l || '', k: nm.k || '' };
    localStorage.setItem('yatra-me', JSON.stringify(st.me));
  }
  // Not on the list: the phone gives up the trip code's access and becomes a guest (map only).
  // The name stays with the coordinators, who see it under "Name not on the traveller list".
  async function toGuest(nm, code) {
    await saveName(nm);
    await store.set('claims/' + st.uid, null);
    await store.set('guests/' + st.uid, code);
    st.visitor = true;
    await store.set('members/' + st.uid, null);
  }
  // Phones that joined earlier: make sure they belong to someone on the list. Coordinators keep their access either way.
  let profileChecked = false;
  async function checkProfile() {
    if (profileChecked || !ASK) return;
    profileChecked = true;
    try {
      const [prof, claims, ppl] = await Promise.all([store.get('profiles/' + st.uid), store.get('claims/' + st.uid), store.get('people')]);
      if (prof) { st.me = { f: prof.f, l: prof.l || '', k: prof.k || '' }; localStorage.setItem('yatra-me', JSON.stringify(st.me)); changed(); }
      if (!ppl || !Object.keys(ppl).length) return; // no list yet: nothing to check against
      const linked = Object.keys(claims || {}).some((pid) => linkFits(prof, pid, ppl));
      if (prof && (linked || st.admin)) return;
      const sure = prof && Y.matchName(fullName(prof), ppl).sure; // e.g. the coordinators corrected the list
      if (sure) { await saveMe(st.me, sure, ppl); return; }
      if (prof) { $('nameForm').first.value = prof.f; $('nameForm').last.value = prof.l || ''; $('nameErr').textContent = 'We could not find this name on the traveller list. Please check it.'; }
      $('nameAsk').hidden = false;
    } catch (e) { /* no signal: checked the next time the app opens */ profileChecked = false; }
  }
  // Guests give their name too. Those who came in before that was asked are asked once.
  let guestChecked = false;
  async function checkGuest() {
    if (guestChecked || !ASK) return;
    guestChecked = true;
    try {
      const prof = await store.get('profiles/' + st.uid);
      if (prof) st.me = { f: prof.f, l: prof.l || '', k: prof.k || '' };
      else if (st.visitor && !st.member) $('nameAsk').hidden = false;
    } catch (e) { guestChecked = false; }
  }
  if (!window.ASK_NAMES) { // testing: the start screen asks only the trip code
    document.body.classList.add('no-names');
    document.querySelectorAll('.gate-form input[name="first"], .gate-form input[name="last"]').forEach((i) => { i.required = false; });
    const intro = document.querySelector('#view-gate .gate-form') && document.querySelector('#view-gate .gate-form').previousElementSibling;
    if (intro) intro.textContent = 'Enter the trip code from the yatra WhatsApp group to open the app.';
  }
  $('nameForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const f = e.target, nm = { f: cleanName(f.first.value), l: cleanName(f.last.value) };
    if (!nm.f) { $('nameErr').textContent = 'Please enter your first name.'; return; }
    const btn = e.submitter || f.querySelector('button');
    btn.disabled = true;
    (async () => {
      if (st.visitor && !st.member && !st.admin) {
        await saveName(nm);
        $('nameAsk').hidden = true;
        Y.toast(`Thank you, ${nm.f} 🙏`);
        return;
      }
      const ppl = (await store.get('people')) || {};
      const pid = await findMe(nm, ppl, st.admin || !Object.keys(ppl).length);
      if (pid === undefined) return;
      if (pid || st.admin || !Object.keys(ppl).length) {
        await saveMe(nm, pid, ppl);
        $('nameAsk').hidden = true;
        Y.toast(`Thank you, ${nm.f} Swamy 🙏`);
        return;
      }
      await toGuest(nm, await store.get('members/' + st.uid));
      if (Y.pushOff) await Y.pushOff().catch(() => {}); // guests get no alarms
      localStorage.removeItem(CACHE);
      localStorage.removeItem('yatra-rooms');
      localStorage.removeItem('yatra-boardBy-' + store.mode);
      localStorage.setItem('yatra-role', 'visitor');
      location.reload(); // nothing a swami could see stays on the screen
    })().catch((err) => { $('nameErr').textContent = 'Could not save: ' + err.message; }).finally(() => { btn.disabled = false; });
  });

  // ---------- join / who uses this phone ----------
  function joinHtml(compact) {
    if (store.mode === 'off') {
      return `<div class="card join"><h2>For travellers on the bus</h2>
        <p class="small">Attendance, food orders and bus-time alarms switch on once the coordinators set up the free database (see README).</p></div>`;
    }
    if (!st.member) {
      return `<div class="card join"><h2>Travelling on the bus?</h2>
        <p class="small">Enter the trip code from the yatra WhatsApp group for food choices, bus-time alarms and the help button. Coordinators enter the coordinator code.</p>
        <form class="join-form" data-join>
          <input name="code" autocomplete="off" autocapitalize="characters" placeholder="Trip code" required>
          <button class="btn primary" type="submit">Join</button>
        </form>
        <p class="warn" data-join-err></p></div>`;
    }
    // the name form (Change): own first and last name, and a child's name if one travels too
    if (st.editingMine && !compact) {
      const m = st.me || {};
      return `<form class="card join name-edit" data-name-edit><h2>📱 On this phone</h2>
        <label class="small" for="neF">First name</label><input id="neF" name="first" autocomplete="given-name" autocapitalize="words" maxlength="30" value="${esc(m.f || '')}" required>
        <label class="small" for="neL">Last name (optional)</label><input id="neL" name="last" autocomplete="family-name" autocapitalize="words" maxlength="30" value="${esc(m.l || '')}">
        <label class="small" for="neK">Child's name <span class="muted">(optional, if your child travels with you)</span></label><input id="neK" name="kid" autocapitalize="words" maxlength="40" value="${esc(m.k || '')}">
        <p class="warn" data-name-err></p>
        <div class="row"><button type="submit" class="btn primary">Save</button><button type="button" class="btn" data-who-cancel>Cancel</button></div></form>`;
    }
    if (compact) return '';
    const me = st.me ? `${st.me.f} ${st.me.l || ''}`.trim() : '';
    return `<div class="card join done"><h2>📱 On this phone</h2>
      ${me ? `<div class="me-name">👤&nbsp; ${esc(me)}</div>` : '<div class="small">Your name is not saved yet.</div>'}
      ${st.me && st.me.k ? `<div class="kid-name">🧒&nbsp; ${esc(st.me.k)}</div>` : ''}
      <div class="row"><button type="button" class="btn" data-who-edit>Change</button>
      ${st.admin ? '<a class="btn" href="tracker.html">Coordinator tools →</a>' : ''}</div>
      ${st.admin ? '<div class="small role-note">✓ This phone is a coordinator</div>' : `<details class="coord-code"><summary class="small">Coordinator? Enter the coordinator code</summary>
        <form class="join-form" data-join><input name="code" autocomplete="off" autocapitalize="characters" placeholder="Coordinator code" required>
        <button class="btn primary" type="submit">Enter</button></form><p class="warn" data-join-err></p></details>`}</div>`;
  }
  const refused = (err) => /permission/i.test(err.message);
  // true if the server took the code, false if it is not that code; no signal or anything else is an error
  const tryCode = (k, code) => store.set(k + '/' + st.uid, code).then(() => true, (err) => { if (refused(err)) return false; throw err; });
  // Swami code + a name on the traveller list = swami. Swami code + a name that isn't = guest. Then the coordinator code, then the guest code (any name).
  // Returns a message to show, or nothing when the phone is in.
  async function join(code, nm) {
    const named = nm && nm.f;
    const asGuest = async () => {
      if (st.member || !(await tryCode('guests', code))) return false;
      st.visitor = true;
      if (named) { guestChecked = true; await saveName(nm).catch(() => { guestChecked = false; }); }
      if (!guestChecked) checkGuest(); // no name yet: asked now
      Y.setRole('visitor');
      Y.showView('trip');
      Y.toast('Welcome! Follow the yatra here 🙏');
      return true;
    };
    if (nm && !named) return 'Please enter your first name.';
    if (!st.member) {
      st.joining = true; // the screens wait until the name is checked
      let msg = '', ok = false;
      try {
        ok = await tryCode('members', code);
        if (ok && named) {
          const ppl = (await store.get('people')) || {}, empty = !Object.keys(ppl).length;
          const pid = await findMe(nm, ppl, empty);
          if (pid || empty) { await saveMe(nm, pid, ppl); profileChecked = true; }
          else if (pid === null) await toGuest(nm, code);
          else { await store.set('members/' + st.uid, null); msg = 'Check the spelling of your name and try again.'; }
        }
      } catch (err) {
        if (ok) await store.set('members/' + st.uid, null).catch(() => {});
        throw err;
      } finally {
        st.joining = false;
        onMember(lastMember); // shows the right screens for what the server has now
      }
      if (ok) {
        if (msg) return msg;
        Y.showView('trip');
        Y.toast(st.member ? (named ? `Welcome, ${nm.f} Swamy 🙏` : 'Welcome, Swamy 🙏') : 'You are following as a guest 🙏');
        return '';
      }
    }
    if (await tryCode('coords', code)) {
      if (named) {
        const ppl = (await store.get('people').catch(() => null)) || {};
        await saveMe(nm, await findMe(nm, ppl, true), ppl).catch(() => {}); // a coordinator needn't be on the list
      }
      Y.toast('This phone is now a coordinator ✓');
      localStorage.setItem('yatra-role', 'admin');
      setTimeout(() => location.reload(), 800); // reload so every screen picks up coordinator access
      return '';
    }
    return (await asGuest()) ? '' : 'That code is not right. Please check with the coordinators.';
  }
  document.addEventListener('submit', (e) => {
    const f = e.target.closest('[data-join]');
    if (!f) return;
    e.preventDefault();
    const code = f.code.value.trim().toUpperCase();
    const errEl = f.parentElement.querySelector('[data-join-err]');
    errEl.textContent = '';
    let nm = f.first ? { f: cleanName(f.first.value), l: cleanName(f.last.value) } : null;
    if (nm && !window.ASK_NAMES && (!nm.f || !nm.l)) nm = null; // names switched off: the code is enough
    const wrong = (err) => {
      errEl.textContent = /permission/i.test(err.message) ? 'That code is not right. Please check with the coordinators.' : 'Could not join: ' + err.message;
    };
    const btn = f.querySelector('button[type="submit"]');
    btn.disabled = true;
    join(code, nm).then((msg) => { if (msg) errEl.textContent = msg; }).catch(wrong).finally(() => { btn.disabled = false; });
  });
  // remember ticks while choosing, so live updates from other phones don't reset them
  document.addEventListener('change', (e) => {
    if (!e.target.matches('.who-list input')) return;
    st.pick = new Set([...e.target.closest('.who-list').querySelectorAll('input:checked')].map((i) => i.value));
  });
  document.addEventListener('input', (e) => {
    if (!e.target.matches('[data-who-find]')) return;
    const q = e.target.value.trim().toLowerCase();
    e.target.nextElementSibling.querySelectorAll('label').forEach((l) => { l.hidden = q && !l.dataset.name.includes(q); });
  });
  document.addEventListener('click', (e) => {
    const t = e.target;
    if (t.matches('[data-who-save]')) {
      const picked = [...(st.pick || new Set(st.mine))].filter((p) => st.people[p]);
      if (!picked.length) { Y.toast('Tick at least one name'); return; }
      const v = {};
      picked.forEach((p) => { v[p] = true; });
      store.set('claims/' + st.uid, v).then(() => { st.mine = picked; st.pick = null; st.editingMine = false; changed(); Y.toast('Saved ✓'); })
        .catch((err) => Y.toast('Could not save: ' + err.message));
    } else if (t.matches('[data-who-edit]')) { st.editingMine = true; changed(); }
    else if (t.matches('[data-who-cancel]')) { st.editingMine = false; st.pick = null; changed(); }
  });
  document.addEventListener('submit', (e) => {
    const f = e.target.closest('[data-name-edit]');
    if (!f) return;
    e.preventDefault();
    const nm = { f: cleanName(f.first.value), l: cleanName(f.last.value), k: String(f.kid.value || '').trim().replace(/\s+/g, ' ').slice(0, 40) };
    const err = f.querySelector('[data-name-err]');
    if (!nm.f) { err.textContent = 'Please enter your first name.'; return; }
    (async () => {
      const ppl = (await store.get('people')) || {}, old = st.me || {};
      const same = old.f === nm.f && (old.l || '') === nm.l, oldKid = kidPid(old, ppl);
      let pid = same ? st.mine.find((p) => ppl[p] && p !== oldKid) : null; // only the child changed
      if (!pid) pid = await findMe(nm, ppl, true);
      if (!pid && !st.admin && Object.keys(ppl).length) { err.textContent = 'That name is not on the traveller list. Check the spelling, or ask a coordinator to add you.'; return; }
      await saveMe(nm, pid, ppl);
      st.editingMine = false;
      changed();
      Y.toast('Saved ✓');
    })().catch((x) => { err.textContent = 'Could not save: ' + x.message; });
  });

  // ---------- attendance ----------
  // A place is an itinerary stop ("0", "1", …) or one added on the day (places/{id}: {n, ts}).
  // Attendance is kept per place: att/{place}/{pid} = time ticked. Anyone with the trip code can tick any name.
  const PLACE_KEY = 'yatra-place';
  const placeList = () => {
    const stops = S.slice(0, N - 1).map((s, i) => [String(i), s.name]);
    const extra = Object.entries(st.places || {}).filter(([, p]) => p && p.n).sort((a, b) => (a[1].ts || 0) - (b[1].ts || 0)).map(([k, p]) => [k, p.n]);
    return stops.concat(extra);
  };
  function defaultPlace() {
    try { // the place this phone chose in the last few hours
      const v = JSON.parse(localStorage.getItem(PLACE_KEY));
      if (v && Date.now() - v.at < 6 * 3600000 && placeList().some(([k]) => k === v.k)) return v.k;
    } catch (e) { /* ignore */ }
    const p = st.progress, cur = Y.currentStop(p, N), nx = Y.nextStop(p, N);
    if (st.boardBy && Date.now() < st.boardBy.at + 30 * 60000) return String(st.boardBy.i); // the stop we are about to leave
    if (cur >= 0 && cur < N - 1) return String(cur);
    if (nx > 0) return String(nx);
    if (nx === -1) return String(N - 2);
    return '0';
  }
  const curPlace = () => (st.rollStop != null && placeList().some(([k]) => k === st.rollStop) ? st.rollStop : defaultPlace());
  function choosePlace(k) {
    st.rollStop = k;
    try { localStorage.setItem(PLACE_KEY, JSON.stringify({ k, at: Date.now() })); } catch (e) { /* ignore */ }
  }
  function checkIn(stop, pids) {
    const list = pids || mineValid();
    if (!list.length) return Promise.reject(new Error('Pick who uses this phone first (Yatra info tab).'));
    const o = {};
    list.forEach((p) => { o[p] = Date.now(); });
    return store.update('att/' + stop, o);
  }
  // Place: one box you can type in or pick from. Typing filters the list; a name that isn't there becomes a new place.
  const placeName = (k) => (placeList().find(([x]) => x === k) || [, ''])[1];
  function renderRoll() {
    const box = $('rollBox');
    if (store.mode === 'off' || !st.admin) { // attendance is for coordinators only
      $('rollJoin').innerHTML = Y.role() === 'admin' && store.mode !== 'off' ? '<p class="small pad">Loading…</p>' // still checking this phone
        : st.member ? '<p class="small pad">Attendance is kept by the coordinators.</p>' : joinHtml('roll');
      box.innerHTML = '';
      return;
    }
    $('rollJoin').innerHTML = '';
    const list = people();
    if (!list.length) { box.innerHTML = '<p class="small pad">No travellers yet. Coordinators add names on the coordinator page.</p>'; return; }
    if (!box.querySelector('.combo')) { // built once, so live updates never interrupt typing
      box.innerHTML = `
        <div class="card roll-head">
          <label class="small" for="placeIn">Place</label>
          <div class="combo">
            <input id="placeIn" class="place-in" autocomplete="off" maxlength="40" enterkeyhint="done" role="combobox" aria-expanded="false" aria-controls="placeList">
            <button type="button" class="combo-arrow" tabindex="-1" aria-label="Show places">▾</button>
            <ul id="placeList" class="combo-list" role="listbox" hidden></ul>
          </div>
          <div class="small place-addr" hidden><span></span> <button type="button" class="act-edit" data-place-addr></button></div>
          <div class="roll-time">
            <label class="small" for="rtIn">Back on the bus by <span class="rt-hint">(everyone's alarm rings at this time)</span></label>
            <div class="rt-row"><input id="rtIn" class="rt-in" type="time" required><button type="button" class="btn primary small-btn" data-rt-set>Set</button>
              <button type="button" class="btn small-btn" data-rt-clear>Clear</button></div>
            <div class="small rt-now"></div>
          </div>
          <div class="roll-stats"></div>
        </div>
        <div class="roll-tools"></div>
        <div class="plist"></div>`;
    }
    const place = curPlace();
    const inp = box.querySelector('.place-in');
    if (document.activeElement !== inp) inp.value = placeName(place);
    // a place added on the day can have an address (shown on the Yatra screen)
    const own = st.places[place], pa = box.querySelector('.place-addr');
    pa.hidden = !own || !st.admin;
    if (own) {
      pa.querySelector('span').textContent = own.a || '';
      pa.querySelector('button').textContent = '✎ Edit name / address';
    }
    const att = st.att[place] || {};
    const here = list.filter(([pid]) => att[pid]).length, missing = list.length - here;
    const reorder = st.admin && st.reordering;
    // the return time (boardBy) that every phone's countdown and alarm follow
    const bb = st.boardBy, bbOn = bb && bb.at && Date.now() < bb.at + 30 * 60000;
    box.querySelector('.rt-now').innerHTML = bbOn
      ? `Now set: <b>${t12(bb.at)}</b> at ${esc(bb.name || placeName(String(bb.i)))}${Date.now() > bb.at ? ' (time is up)' : ''}`
      : 'No return time set — swamis see no countdown.';
    const rtIn = box.querySelector('.rt-in');
    if (document.activeElement !== rtIn && !rtIn.dataset.touched) {
      rtIn.value = bbOn ? new Date(bb.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: T.tz }) : '';
    }
    const usersOpen = !!box.querySelector('.app-users[open]');
    box.querySelector('.roll-stats').innerHTML = `
      <div class="roll-count ${missing ? '' : 'all'}"><b>${here}</b> of ${list.length} on the bus${missing ? '' : ' · everyone is here 🙏'}</div>
      <div class="bar"><i style="width:${Math.round((here / list.length) * 100)}%"></i></div>
      ${st.admin ? `<div class="row"><button type="button" class="btn small-btn" data-reorder>${reorder ? '✓ Done' : '↕ Change order'}</button></div>` : ''}`;
    // the search box stays in place when live updates redraw the list, so typing is never interrupted
    const tools = box.querySelector('.roll-tools');
    if (reorder) tools.innerHTML = '<p class="small pad">Use ▲ ▼ to move names. The new order is saved for everyone.</p>';
    else {
      const hint = `Search ${list.length} names`;
      if (!tools.querySelector('.find')) tools.innerHTML = Y.findBox('', hint);
      const f = tools.querySelector('.find');
      f.dataset.hint = hint;
      f.setAttribute('aria-label', hint);
    }
    const q = Y.findText(tools.querySelector('.find'));
    const match = (p) => !q || p.n.toLowerCase().includes(q);
    const ph = st.phones || {};
    // who is on the app: a phone that ticked this person (matched by name or chosen under "who uses this phone")
    const onApp = {};
    Object.entries(st.claimsAll || {}).forEach(([uid, c]) => Object.keys(c || {}).forEach((pid) => {
      const pr = st.profiles[uid];
      if (linkFits(pr, pid, st.people)) (onApp[pid] = onApp[pid] || []).push(fullName(pr) + (pr.k ? ' + ' + pr.k : ''));
    }));
    const inApp = list.filter(([pid]) => onApp[pid]), notYet = list.filter(([pid]) => !onApp[pid]);
    const when = (ts) => new Date(ts).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: T.tz });
    const swamiPhone = (uid) => Object.keys((st.claimsAll || {})[uid] || {}).some((pid) => linkFits(st.profiles[uid], pid, st.people));
    // each name once, with its latest login, however many devices it is on (capitals and spaces don't matter)
    const key = nameKey;
    const once = (rows, skip) => {
      const seen = new Set(skip);
      return rows.map(([, pr]) => pr).sort((x, y) => y.ts - x.ts).filter((pr) => { const k = key(fullName(pr)); return !seen.has(k) && seen.add(k); });
    };
    const nameLi = (pr) => `<li>${esc(fullName(pr))} <span class="muted">${when(pr.ts)}</span></li>`;
    const others = Object.entries(st.profiles || {}).filter(([uid, pr]) => pr && !swamiPhone(uid));
    const listed = inApp.map(([, p]) => key(p.n)); // a swami who also tried the guest code is already under "Logged in"
    // names given with the trip code that fit nobody: these phones see only the map
    const unmatched = once(others.filter(([uid, pr]) => !st.guests[uid] && !Y.matchName(fullName(pr), st.people).sure), listed);
    const guestLi = (pr) => nameLi(pr).replace('</li>', fits(pr).length ? ` <button type="button" class="act-edit" data-mk-swami="${esc(key(fullName(pr)))}">Move to swami</button></li>` : '</li>');
    const guests = once(others.filter(([uid]) => st.guests[uid] && uid !== st.uid), [...listed, ...unmatched.map((pr) => key(fullName(pr)))]);
    box.querySelector('.roll-stats').insertAdjacentHTML('beforeend', `<details class="app-users" ${usersOpen ? 'open' : ''}><summary class="small">📱 App logins: ${inApp.length} of ${list.length} · ${notYet.length} not yet${guests.length ? ` · 👪 ${guests.length} guest${guests.length === 1 ? '' : 's'}` : ''}</summary>
      ${notYet.length ? `<h4 class="miss">Not logged in yet (${notYet.length})</h4><ul>${notYet.map(([, p]) => `<li>${esc(p.n)}</li>`).join('')}</ul>` : '<p class="small">Everyone has logged in 🙏</p>'}
      ${inApp.length ? `<h4>Logged in (${inApp.length})</h4><ul>${inApp.map(([pid, p]) => {
        const typed = [...new Map(onApp[pid].map((n) => [key(n), n])).values()].filter((n) => n.toLowerCase() !== p.n.toLowerCase());
        return `<li>${esc(p.n)}${typed.length ? ` <span class="muted">typed “${esc(typed.join('”, “'))}”</span>` : ''}</li>`;
      }).join('')}</ul>` : ''}
      ${unmatched.length ? `<h4>Name not on the traveller list (${unmatched.length})</h4><ul>${unmatched.map(nameLi).join('')}</ul><p class="small">Add the name under Coordinator tools → People, then ask them to enter the trip code again. Until then they see only the map (coordinators keep full access).</p>` : ''}
      <h4>👪 Guests (${guests.length})</h4>${guests.length ? `<ul>${guests.map(guestLi).join('')}</ul>${guests.some((pr) => fits(pr).length) ? '<p class="small"><b>Move to swami</b> shows for names that look like someone on the traveller list. Tap it only if you are sure it is that swami.</p>' : ''}` : '<p class="small">No guest has given a name yet.</p>'}
    </details>`);
    const tel = (n) => String(n).replace(/[^\d+]/g, '');
    const wa = (n) => { const d = tel(n).replace(/^\+/, ''); return d.length === 10 ? '1' + d : d; }; // US numbers without +1
    box.querySelector('.plist').innerHTML = list.map(([pid, p], idx) => reorder
      ? `<div class="person ro reo" data-pid="${pid}"><span class="num">${idx + 1}</span><span class="pn">${esc(p.n)}</span>
          <span class="mv"><button type="button" data-mv="-1" ${idx ? '' : 'disabled'} aria-label="Move up">▲</button><button type="button" data-mv="1" ${idx < list.length - 1 ? '' : 'disabled'} aria-label="Move down">▼</button></span></div>`
      : `<div class="prow" ${match(p) ? '' : 'hidden'}><button type="button" class="person ${att[pid] ? 'on' : ''}" data-pid="${pid}">
          <span class="tick">${att[pid] ? '✓' : ''}</span><span class="pn">${esc(p.n)}${onApp[pid] ? `<span class="signed" title="On the app: ${esc(onApp[pid].join(', '))}">📱</span>` : ''}</span><span class="pt">${att[pid] ? t12(att[pid]) : ''}</span></button>
          ${ph[pid] ? `<a class="pc" href="tel:${esc(tel(ph[pid]))}" aria-label="Call ${esc(p.n)}">📞</a><a class="pc wa" href="https://wa.me/${esc(wa(ph[pid]))}" target="_blank" rel="noopener" aria-label="WhatsApp ${esc(p.n)}">💬</a>` : ''}</div>`).join('');
    if (!box.querySelector('.combo-list').hidden) showPlaces();
  }

  // ----- the Place box -----
  let showAll = false; // opened with the arrow or on focus: list every place until the user types
  function showPlaces() {
    const box = $('rollBox'), inp = box.querySelector('.place-in'), ul = box.querySelector('.combo-list');
    const q = showAll ? '' : inp.value.trim().toLowerCase();
    const all = placeList(), cur = curPlace();
    const hits = all.filter(([, n]) => !q || n.toLowerCase().includes(q));
    const exact = q && all.some(([, n]) => n.toLowerCase() === q);
    const typed = inp.value.trim();
    ul.innerHTML = hits.map(([k, n]) => `<li role="option" data-k="${esc(k)}" class="${k === cur ? 'cur' : ''}">
        <span>${esc(n)}</span>${st.admin && !/^\d+$/.test(k) ? `<button type="button" class="combo-del" data-del="${esc(k)}" aria-label="Remove ${esc(n)}">✕</button>` : ''}</li>`).join('')
      + (q && !exact ? `<li role="option" class="combo-new" data-new="1"><span>“${esc(typed)}”</span><em>new place</em></li>` : '')
      || '<li class="combo-empty">No places</li>';
    ul.hidden = false;
    inp.setAttribute('aria-expanded', 'true');
  }
  let closedAt = 0;
  function closePlaces() {
    const box = $('rollBox'), ul = box.querySelector('.combo-list');
    if (!ul) return;
    if (!ul.hidden) closedAt = Date.now();
    ul.hidden = true;
    box.querySelector('.place-in').setAttribute('aria-expanded', 'false');
    showAll = false;
  }
  // pick an existing place by key, or by the typed name (a new name is saved as a new place)
  function commitPlace(k, typed) {
    const inp = $('rollBox').querySelector('.place-in');
    closePlaces();
    if (k == null) {
      const n = (typed == null ? inp.value : typed).trim().replace(/\s+/g, ' ').slice(0, 40);
      if (!n) { inp.value = placeName(curPlace()); inp.blur(); return; }
      const same = placeList().find(([, x]) => x.toLowerCase() === n.toLowerCase());
      if (same) k = same[0];
      else {
        k = store.newKey();
        const v = Object.assign({ n, ts: Date.now() }, Y.busSpot ? Y.busSpot() : {}); // also shown on the Yatra screen
        st.places = Object.assign({}, st.places, { [k]: v });
        store.set('places/' + k, v).then(() => Y.toast('New place saved: ' + n))
          .catch((err) => { delete st.places[k]; st.rollStop = null; renderRoll(); Y.toast('Could not save the place: ' + err.message); });
      }
    }
    if (k !== curPlace() || st.rollStop != null) choosePlace(k); // just looking keeps the automatic place
    inp.value = placeName(k);
    inp.blur();
    renderRoll();
  }
  const rb = $('rollBox');
  rb.addEventListener('focusin', (e) => {
    if (!e.target.matches('.place-in')) return;
    // start empty so typing replaces the name; the current place stays visible as the hint
    e.target.placeholder = e.target.value || 'Type or pick a place';
    e.target.value = '';
    showAll = true;
    showPlaces();
  });
  rb.addEventListener('focusout', (e) => {
    if (!e.target.matches('.place-in')) return;
    // let a tap on a suggestion land first
    setTimeout(() => {
      if (document.activeElement === e.target) return;
      const ul = rb.querySelector('.combo-list');
      if (ul && !ul.hidden) commitPlace(null);
    }, 150);
  });
  rb.addEventListener('keydown', (e) => {
    if (!e.target.matches('.place-in')) return;
    const ul = rb.querySelector('.combo-list'), opts = [...ul.querySelectorAll('li[data-k], li[data-new]')];
    const i = opts.findIndex((o) => o.classList.contains('hl'));
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (ul.hidden) showPlaces();
      const j = Math.max(0, Math.min(opts.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)));
      opts.forEach((o, x) => o.classList.toggle('hl', x === j));
      opts[j] && opts[j].scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const h = opts[i];
      commitPlace(h && h.dataset.k != null ? h.dataset.k : null);
    } else if (e.key === 'Escape') {
      e.target.value = placeName(curPlace());
      closePlaces();
      e.target.blur();
    }
  });
  rb.addEventListener('mousedown', (e) => { if (e.target.closest('.combo-list, .combo-arrow')) e.preventDefault(); }); // keep focus in the box
  rb.addEventListener('input', (e) => {
    if (e.target.matches('.place-in')) { showAll = false; showPlaces(); return; }
    if (!e.target.matches('.find')) return;
    const q = Y.findText(e.target);
    rb.querySelectorAll('.prow').forEach((r) => { r.hidden = q && !r.querySelector('.pn').textContent.toLowerCase().includes(q); });
  });
  // while the list is open, a tap outside only closes it (so it can't tick a name by accident)
  document.addEventListener('click', (e) => {
    const ul = rb.querySelector('.combo-list');
    if (!ul || e.target.closest('#rollBox .combo')) return;
    if (ul.hidden) { // the list may have just closed because the box lost focus on this same tap
      if (Date.now() - closedAt < 600 && e.target.closest('#rollBox')) { e.preventDefault(); e.stopPropagation(); }
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    const inp = rb.querySelector('.place-in');
    if (document.activeElement === inp) inp.blur(); // its focusout saves what was typed
    else commitPlace(null); // focus already left on this tap: save what was typed (or put the name back)
  }, true);
  rb.addEventListener('click', (e) => {
    if (e.target.closest('.combo-arrow')) {
      const ul = rb.querySelector('.combo-list'), inp = rb.querySelector('.place-in');
      if (ul.hidden) { inp.focus(); showAll = true; showPlaces(); } else { inp.value = placeName(curPlace()); closePlaces(); inp.blur(); }
      return;
    }
    const del = e.target.closest('[data-del]');
    if (del) {
      const k = del.dataset.del, n = placeName(k);
      if (!confirm(`Remove the place "${n}"? Its attendance ticks are removed too.`)) return;
      delete st.places[k];
      if (st.rollStop === k) st.rollStop = null;
      try { localStorage.removeItem(PLACE_KEY); } catch (err) { /* ignore */ }
      // ticks are removed name by name (the rules allow writes per person, not the whole place at once)
      const clear = {};
      Object.keys(st.att[k] || {}).forEach((pid) => { clear[pid] = null; });
      Promise.all([store.set('places/' + k, null), Object.keys(clear).length ? store.update('att/' + k, clear) : null])
        .catch((err) => Y.toast('Could not remove: ' + err.message));
      rb.querySelector('.place-in').value = placeName(curPlace());
      showPlaces();
      renderRoll();
      return;
    }
    const opt = e.target.closest('.combo-list li[data-k], .combo-list li[data-new]');
    if (opt) { commitPlace(opt.dataset.k != null ? opt.dataset.k : null); return; }
    if (e.target.closest('[data-place-addr]')) { Y.editStop(curPlace(), st.places[curPlace()]); return; }
    const mk = e.target.closest('[data-mk-swami]');
    if (mk) { moveToSwami(mk.dataset.mkSwami); return; }
    if (e.target.closest('[data-reorder]')) { st.reordering = !st.reordering; renderRoll(); return; }
    if (e.target.closest('[data-rt-set]')) { setReturnTime(); return; }
    if (e.target.closest('[data-rt-clear]')) {
      clearReturn();
      const i = rb.querySelector('.rt-in'); i.value = ''; delete i.dataset.touched;
      return;
    }
    const mv = e.target.closest('[data-mv]');
    if (mv) { move(mv.closest('.person').dataset.pid, +mv.dataset.mv); return; }
    const b = e.target.closest('button.person');
    if (!b) return;
    const place = curPlace(), pid = b.dataset.pid;
    const on = st.att[place] && st.att[place][pid];
    // show the change at once, even before the database answers (weak signal)
    st.att = Object.assign({}, st.att, { [place]: Object.assign({}, st.att[place]) });
    if (on) delete st.att[place][pid]; else st.att[place][pid] = Date.now();
    renderRoll();
    if (Y.busTick) Y.busTick(place, pid); // ticked swamis' phones stop getting bus-time reminders
    store.set(`att/${place}/${pid}`, on ? null : Date.now()).catch((err) => Y.toast('Could not save: ' + err.message));
  });
  rb.addEventListener('change', (e) => { if (e.target.matches('.rt-in')) e.target.dataset.touched = '1'; });
  // coordinators: the time everyone must be back on the bus at the chosen place (every phone counts down to it)
  function setReturnTime() {
    const inp = rb.querySelector('.rt-in'), at = returnMs(inp.value);
    if (at == null) { Y.toast('Pick a time first'); inp.focus(); return; }
    const place = curPlace();
    setReturn(place, placeName(place), at).then((ok) => { if (ok) delete inp.dataset.touched; });
  }
  function returnMs(v) { // "HH:MM" → the time today (or tomorrow, e.g. set late at night for the morning)
    if (!/^\d{2}:\d{2}/.test(v || '')) return null;
    const [h, m] = v.split(':').map(Number);
    const d = new Date();
    d.setHours(h, m, 0, 0);
    if (d.getTime() < Date.now() - 12 * 3600000) d.setDate(d.getDate() + 1);
    return d.getTime();
  }
  // Set by hand (m: 1): the bus phone keeps it instead of the planned time. c = where the bus was when it was set.
  const byHand = (o) => Object.assign(o, { m: 1, ts: Date.now(), c: Y.currentStop(st.progress, N) + '/' + Y.nextStop(st.progress, N) });
  function setReturn(i, name, at) {
    return store.set('boardBy', byHand({ i: String(i), name: name || '', at }))
      .then(() => { Y.toast(`Everyone back on the bus by ${t12(at)} ✓`); return true; })
      .catch((err) => { Y.toast('Could not set the time: ' + err.message); return false; });
  }
  function clearReturn() { // at 0 = no return time (kept as a record, so the bus phone does not put the planned time back)
    const b = st.boardBy || { i: curPlace(), name: '' };
    return store.set('boardBy', byHand({ i: String(b.i), name: b.name || '', at: 0 }))
      .then(() => Y.toast('Return time cleared for everyone ✓')).catch((err) => Y.toast('Could not clear: ' + err.message));
  }
  Object.assign(Y.crew, { setReturn, clearReturn, returnMs });
  // coordinators: move a name up or down; the order is saved for every phone
  function move(pid, d) {
    const list = people().map(([p]) => p), i = list.indexOf(pid), j = i + d;
    if (i < 0 || j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    const upd = {};
    list.forEach((p, o) => { if (st.people[p].o !== o) { upd[p + '/o'] = o; st.people[p] = Object.assign({}, st.people[p], { o }); } });
    renderRoll();
    const el = $('rollBox').querySelector(`.person[data-pid="${pid}"]`);
    el && el.scrollIntoView({ block: 'nearest' });
    store.update('people', upd).catch((err) => Y.toast('Could not save the order: ' + err.message));
  }

  // ---------- food ----------
  const items = (f) => Object.entries((f && f.items) || {}).filter(([, it]) => it && it.n).sort((a, b) => (a[1].o ?? 0) - (b[1].o ?? 0));
  const closed = (f) => f && f.by && Date.now() > f.by;
  // A meal is usually at a stop (key = stop number); it can also have its own place and time
  // (key like "e1", with place and at), e.g. the lunch before the yatra.
  const stopMs = (k) => { const s = S[k]; return s ? new Date(s.arrive || s.depart).getTime() : 0; };
  const mealAt = (k) => (st.food[k] && st.food[k].at) || stopMs(k);
  const mealPlace = (k) => (st.food[k] && st.food[k].place) || (S[k] ? S[k].name : 'Meal');
  const mealWhen = (k) => {
    const f = st.food[k] || {}, s = S[k];
    const day = Y.fmtDay(new Date(mealAt(k)).toISOString(), T.tz);
    return [day, f.what, !f.at && s && s.arrive ? 'arrive ' + Y.fmtTime(s.arrive, T.tz) : ''].filter(Boolean).join(' · ');
  };
  const sponsorsHtml = (f) => {
    if (!f.sponsor) return '';
    const names = String(f.sponsor).split(/\s*[,\n]\s*/).filter(Boolean);
    return names.length > 1
      ? `<div class="sponsor">🙏 Sponsored by</div><ul class="sponsor-list">${names.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>`
      : `<div class="sponsor">🙏 Sponsored by <b>${esc(names[0])}</b></div>`;
  };
  function totals(i) {
    const f = st.food[i], ord = st.orders[i] || {}, list = people();
    const count = {}, who = {};
    let none = 0;
    const noAnswer = [];
    list.forEach(([pid, p]) => {
      const o = ord[pid];
      if (!o) { noAnswer.push(p.n); return; }
      if (o.none) { none++; return; }
      Object.keys(o).forEach((k) => { count[k] = (count[k] || 0) + 1; (who[k] = who[k] || []).push(p.n); });
    });
    return { f, count, who, none, noAnswer, list };
  }
  function orderText(i) {
    const { f, count, who, none, noAnswer, list } = totals(i);
    const lines = [`🍛 Food order — ${mealPlace(i)}`, mealWhen(i)];
    if (f.sponsor) lines.push('Sponsor: ' + f.sponsor);
    lines.push('');
    items(f).forEach(([k, it]) => { if (count[k]) lines.push(`${it.n} × ${count[k]}`); });
    lines.push('', `Ordered: ${list.length - none - noAnswer.length} people · No food: ${none} · Not answered: ${noAnswer.length}`);
    lines.push('', 'Names:');
    items(f).forEach(([k, it]) => { if (who[k]) lines.push(`${it.n}: ${who[k].join(', ')}`); });
    return lines.join('\n');
  }
  function renderFood() {
    const box = $('foodBox');
    $('foodJoin').innerHTML = joinHtml('food');
    if (store.mode === 'off' || !st.member) { box.innerHTML = ''; return; }
    const stops = Object.keys(st.food || {}).filter((i) => { const f = st.food[i]; return f && (items(f).length || f.sponsor || f.note); })
      .sort((a, b) => mealAt(a) - mealAt(b));
    if (!stops.length) { box.innerHTML = '<p class="small pad">No food menus yet. Coordinators add the sponsor and menu for each temple on the coordinator page.</p>'; return; }
    const openNow = new Set([...box.querySelectorAll('details.food[open]')].map((d) => d.dataset.i));
    const firstOpen = stops.find((i) => (S[i] && !st.food[i].at ? st.progress.departed[i] == null : mealAt(i) + 3600000 > Date.now())) ?? stops[stops.length - 1];
    const mine = mineValid();
    box.innerHTML = stops.map((i) => {
      const f = st.food[i], its = items(f), isClosed = closed(f), ord = st.orders[i] || {};
      const { count, none, noAnswer, list } = totals(i);
      const rows = [...mine, ...(st.extra[i] || []).filter((p) => !mine.includes(p))].filter((p) => st.people[p]);
      const personRow = (pid) => {
        const o = ord[pid] || {};
        const dis = isClosed && !st.admin ? 'disabled' : '';
        return `<div class="order-row" data-i="${i}" data-pid="${pid}"><div class="pn">${esc(st.people[pid].n)}</div><div class="chips">
          ${its.map(([k, it]) => `<button type="button" class="chip ${o[k] ? 'on' : ''}" data-item="${k}" ${dis}>${esc(it.n)}</button>`).join('')}
          <button type="button" class="chip none ${o.none ? 'on' : ''}" data-item="none" ${dis}>No food</button></div></div>`;
      };
      const others = st.admin ? people().filter(([pid]) => !rows.includes(pid)) : [];
      const open = openNow.size ? openNow.has(String(i)) : i === firstOpen;
      const head = `<summary><div><div class="fs">${esc(mealPlace(i))}</div><div class="small">${esc(mealWhen(i))}</div></div>`;
      if (!st.admin || !its.length) { // swamis (and meals without a menu): view only — sponsors and menu
        const myPick = its.length ? mine.map((pid) => { const o = ord[pid]; if (!o || !st.people[pid]) return '';
          const what = o.none ? 'No food' : its.filter(([k]) => o[k]).map(([, it]) => it.n).join(', ');
          return what ? `<div class="small"><b>${esc(st.people[pid].n)}</b>: ${esc(what)}</div>` : ''; }).join('') : '';
        return `<details class="card food" data-i="${i}" ${open ? 'open' : ''}>
        ${head}</summary>
        ${sponsorsHtml(f)}
        ${f.note ? `<div class="small food-note">${esc(f.note)}</div>` : ''}
        ${its.length ? `<h3 class="grp-h">Menu</h3><ul class="food-menu">${its.map(([, it]) => `<li>${esc(it.n)}</li>`).join('')}</ul>` : ''}
        ${myPick ? `<h3 class="grp-h">Your choice</h3>${myPick}` : ''}
      </details>`;
      }
      return `<details class="card food" data-i="${i}" ${open ? 'open' : ''}>
        ${head}
          <span class="fcount">${list.length - noAnswer.length}/${list.length}</span></summary>
        ${sponsorsHtml(f)}
        ${f.note ? `<div class="small">${esc(f.note)}</div>` : ''}
        <div class="small ${isClosed ? 'warn' : ''}">${f.by ? (isClosed ? 'Orders closed ' : 'Choose by ') + dayT(f.by) : ''}</div>
        ${rows.length ? `<h3 class="grp-h">Your choice</h3>${rows.map(personRow).join('')}` : '<p class="small">Use “Choose for someone else” below to enter or change a swami\'s choice.</p>'}
        ${others.length ? `<select class="order-for" data-i="${i}"><option value="">+ Choose for someone else…</option>${others.map(([pid, p]) => `<option value="${pid}">${esc(p.n)}</option>`).join('')}</select>` : ''}
        <h3 class="grp-h">Order so far</h3>
        <div class="tot">${its.map(([k, it]) => `<div><span>${esc(it.n)}</span><b>${count[k] || 0}</b></div>`).join('')}
          <div class="muted"><span>No food</span><b>${none}</b></div>
          <div class="muted"><span>Not answered yet</span><b>${noAnswer.length}</b></div></div>
        ${noAnswer.length && noAnswer.length <= 40 ? `<details class="who-no"><summary class="small">Who hasn't answered</summary><div class="small">${noAnswer.map(esc).join(', ')}</div></details>` : ''}
        <div class="row"><button type="button" class="btn copy-order" data-i="${i}">📋 Copy order for the sponsor</button></div>
      </details>`;
    }).join('');
  }
  $('foodBox').addEventListener('click', (e) => {
    const chip = e.target.closest('.chip');
    if (chip && st.admin) {
      const row = chip.closest('.order-row'), i = row.dataset.i, pid = row.dataset.pid, k = chip.dataset.item;
      const f = st.food[i];
      if (closed(f) && !st.admin) { Y.toast('Orders are closed for this stop'); return; }
      const cur = Object.assign({}, (st.orders[i] || {})[pid]);
      let next;
      if (k === 'none') next = cur.none ? null : { none: 1 };
      else {
        delete cur.none;
        if (cur[k]) delete cur[k]; else cur[k] = 1;
        next = Object.keys(cur).length ? cur : null;
      }
      st.orders[i] = Object.assign({}, st.orders[i], { [pid]: next });
      if (!next) delete st.orders[i][pid];
      renderFood();
      store.set(`orders/${i}/${pid}`, next).catch((err) => Y.toast(/permission/i.test(err.message) ? 'Orders are closed for this stop' : 'Could not save: ' + err.message));
      return;
    }
    const copy = e.target.closest('.copy-order');
    if (copy) {
      const text = orderText(+copy.dataset.i);
      if (navigator.share && /Mobi|Android|iPhone/i.test(navigator.userAgent)) navigator.share({ text }).catch(() => {});
      else navigator.clipboard.writeText(text).then(() => Y.toast('Order copied — paste it into WhatsApp or a text'), () => prompt('Copy the order:', text));
    }
  });
  $('foodBox').addEventListener('change', (e) => {
    if (!e.target.matches('.order-for') || !e.target.value) return;
    const i = e.target.dataset.i;
    st.extra[i] = (st.extra[i] || []).concat(e.target.value);
    renderFood();
  });

  // ---------- Yatra information (info/sections: [{t, items: [text]}], kept in the database behind the trip code) ----------
  function renderInfo() {
    const box = $('infoBox');
    if (!box) return;
    const secs = (st.info && st.info.sections) || [];
    if (!secs.length) { box.innerHTML = '<p class="small">The coordinators will add the yatra instructions here.</p>'; return; }
    const fmt = (t) => esc(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
    const open = new Set([...box.querySelectorAll('details[open]')].map((d) => d.dataset.n));
    box.innerHTML = (st.info.intro ? `<p class="info-intro">${fmt(st.info.intro)}</p>` : '') + secs.map((s, n) => `
      <details class="info-sec" data-n="${n}" ${open.size ? (open.has(String(n)) ? 'open' : '') : n === 0 ? 'open' : ''}>
        <summary>${fmt(s.t)}</summary>
        ${s.p ? `<p class="small">${fmt(s.p)}</p>` : ''}
        <ul>${(s.items || []).map((x) => `<li>${fmt(x)}</li>`).join('')}</ul>
      </details>`).join('');
  }

  // ---------- render ----------
  // ---------- temple contacts (coordinators) ----------
  function renderContacts() {
    const box = $('contactsBox');
    if (!box || !st.admin) return;
    const num = (n) => String(n).replace(/[^\d+]/g, '');
    box.innerHTML = S.map((s, i) => {
      if (!s.temple) return '';
      const c = (st.contacts || {})[i] || {}, list = Object.values(c.list || {});
      return `<div class="card tc"><h3>🛕 ${esc(s.name)}</h3>
        <a class="small" href="https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(s.address || s.city)}" target="_blank" rel="noopener">📍 ${esc(s.address || s.city)}</a>
        ${c.note ? `<p class="tc-note">${esc(c.note)}</p>` : ''}
        ${list.map((p) => `<div class="tc-row"><div class="tc-who"><b>${esc(p.n)}</b>${p.p ? `<div class="small">${esc(p.p)}</div>` : ''}${p.e ? `<div class="small">${esc(p.e)}</div>` : ''}</div>
          ${p.p ? `<a class="btn" href="tel:${esc(num(p.p))}" aria-label="Call ${esc(p.n)}">📞 Call</a>` : ''}
          ${p.e ? `<a class="btn" href="mailto:${esc(p.e)}" aria-label="Email ${esc(p.n)}">✉️ Email</a>` : ''}</div>`).join('')}
        ${!list.length && !c.note ? '<p class="small">No contact added yet.</p>' : ''}</div>`;
    }).join('');
  }

  function renderAll() {
    renderInfo();
    renderContacts();
    renderRoll();
    renderFood();
    const me = $('meCard');
    if (me.matches('form') && st.editingMine) return; // don't redraw while the name is being typed
    const h = joinHtml('');
    me.hidden = !h;
    if (h) me.outerHTML = h.replace(/^<(div|form) class="card join/, '<$1 id="meCard" class="card join');
  }
  renderAll();
  setInterval(() => { if (document.body.dataset.view === 'food') renderFood(); }, 60000); // close orders on time
})();
