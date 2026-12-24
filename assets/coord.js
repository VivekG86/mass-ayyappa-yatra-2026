// Coordinator tools on tracker.html: people list, food sponsors & menus, trip code, and "call everyone back".
(function () {
  const T = window.TRIP, S = T.stops, N = S.length, Y = window.Yatra, store = Y.store;
  const PUSH = window.PUSH_CONFIG || {};
  const $ = (id) => document.getElementById(id);
  const say = (id, text, ok) => {
    const el = $(id);
    el.textContent = text;
    el.className = 'small' + (ok ? ' ok-msg' : text ? ' warn' : '');
    if (ok) setTimeout(() => { if (el.textContent === text) el.textContent = ''; }, 5000);
  };

  if (store.mode === 'off') {
    ['peopleSave', 'codeSave', 'adminCodeSave', 'guestCodeSave', 'callBtn'].forEach((id) => { $(id).disabled = true; });
    $('foodEditors').innerHTML = '<p class="small">Available once Firebase is set up.</p>';
    return;
  }

  let people = {}, food = {}, phones = {};
  store.ready.then(() => store.isAdmin()).then((admin) => {
    if (!admin && store.mode === 'live') {
      say('peopleMsg', 'This phone is not a coordinator yet — open the app and enter the coordinator code.');
    }
    store.on('people', (v) => { people = v || {}; renderPeople(); }, (e) => say('peopleMsg', 'Cannot read the list: ' + e.message));
    store.on('phones', (v) => { phones = v || {}; renderPeople(); }, () => {});
    store.on('secret/adminCode', (v) => { if (document.activeElement !== $('adminCodeInput')) $('adminCodeInput').value = v || ''; }, () => {});
    store.on('food', (v) => { food = v || {}; renderFood(); }, () => {});
    store.on('secret/guestCode', (v) => { if (document.activeElement !== $('guestCodeInput')) $('guestCodeInput').value = v || ''; }, () => {});
    store.on('secret/joinCode', (v) => { if (document.activeElement !== $('codeInput')) $('codeInput').value = v || ''; }, () => {});
  });

  // ---------- people ----------
  const sorted = () => Object.entries(people).filter(([, p]) => p && p.n).sort((a, b) => (a[1].o ?? 0) - (b[1].o ?? 0));
  let peopleDirty = false;
  $('peopleText').addEventListener('input', () => { peopleDirty = true; });
  function renderPeople() {
    if (!peopleDirty) $('peopleText').value = sorted().map(([pid, p]) => p.n + (phones[pid] ? ', ' + phones[pid] : '')).join('\n');
    $('peopleSave').textContent = `Save list (${sorted().length} people)`;
  }
  $('peopleSave').onclick = () => {
    // each line: "Name" or "Name, phone" (a phone number at the end of the line, after a comma, dash or space)
    const lines = $('peopleText').value.split('\n').map((x) => x.trim().replace(/\s+/g, ' ')).filter(Boolean).slice(0, 300).map((x) => {
      const m = x.match(/^(.*?)[\s,;|–-]+(\+?\(?\d[\d\s().-]{6,}\d)$/);
      return m ? { n: m[1].trim(), ph: m[2].replace(/\s+/g, ' ').trim() } : { n: x, ph: '' };
    });
    const names = lines.map((l) => l.n);
    const seen = new Set(), dup = names.filter((n) => { const k = n.toLowerCase(); if (seen.has(k)) return true; seen.add(k); return false; });
    if (dup.length) { say('peopleMsg', 'Same name twice: ' + dup.join(', ') + '. Add an initial to tell them apart.'); return; }
    // keep each person's id when the name is unchanged, so their check-ins and food choices stay
    const byName = {};
    sorted().forEach(([pid, p]) => { byName[p.n.toLowerCase()] = pid; });
    const next = {};
    names.forEach((n, o) => { next[byName[n.toLowerCase()] || store.newKey()] = { n: n.slice(0, 40), o }; });
    const removed = sorted().filter(([pid]) => !next[pid]).map(([, p]) => p.n);
    if (removed.length && !confirm(`Remove ${removed.length} ${removed.length === 1 ? 'person' : 'people'} from the trip?\n\n${removed.join(', ')}`)) return;
    const nextPhones = {};
    Object.keys(next).forEach((pid) => {
      const l = lines.find((x) => x.n.slice(0, 40).toLowerCase() === next[pid].n.toLowerCase());
      if (l && l.ph) nextPhones[pid] = l.ph.slice(0, 30);
    });
    const withPhone = Object.keys(nextPhones).length;
    store.set('people', next).then(() => store.set('phones', nextPhones)).then(() => {
      peopleDirty = false;
      say('peopleMsg', `Saved ${names.length} people ✓${withPhone ? ` (${withPhone} with phone numbers)` : ''}`, true);
    })
      .catch((e) => say('peopleMsg', 'Could not save: ' + e.message));
  };

  // ---------- food menus ----------
  const toInput = (ms) => Y.toInput(ms, T.tz);
  function renderFood() {
    const open = new Set([...document.querySelectorAll('#foodEditors details[open]')].map((d) => d.dataset.i));
    const box = $('foodEditors');
    box.innerHTML = '';
    const keys = S.map((s, i) => String(i)).filter((i) => +i !== N - 1).concat(Object.keys(food).filter((k) => !S[k] && food[k]));
    keys.forEach((i) => {
      const f = food[i] || {};
      const s = { name: f.place || (S[i] ? S[i].name : i) };
      const its = Object.values(f.items || {}).filter((x) => x && x.n).sort((a, b) => (a.o ?? 0) - (b.o ?? 0));
      const d = document.createElement('details');
      d.className = 'ed';
      d.dataset.i = i;
      d.open = open.has(String(i));
      d.innerHTML = `<summary><span></span>${its.length ? `<span class="changed">${its.length} items</span>` : ''}</summary>
        <div class="body food-ed">
          <label>Meal</label><input data-k="what" maxlength="40" placeholder="e.g. Afternoon lunch">
          <label>Sponsors — one per line</label><textarea data-k="sponsor" rows="3" placeholder="e.g. Iyer family"></textarea>
          <label>Menu — one item per line</label><textarea data-k="items" rows="4" placeholder="Veg meals box&#10;Curd rice&#10;Kids meal"></textarea>
          <label>Choices close at (US Eastern)</label><input data-k="by" type="datetime-local">
          <label>Note for travellers</label><input data-k="note" maxlength="120" placeholder="e.g. Pick up at the canteen">
          <div class="row"><button type="button" class="btn primary" data-save>Save ${i}</button>${its.length ? '<button type="button" class="btn" data-clear>Remove menu</button>' : ''}</div>
        </div>`;
      d.querySelector('summary span').textContent = s.name;
      d.querySelector('[data-save]').textContent = 'Save ' + s.name;
      d.querySelector('[data-k="sponsor"]').value = String(f.sponsor || '').split(/\s*,\s*/).join('\n');
      d.querySelector('[data-k="what"]').value = f.what || '';
      d.querySelector('[data-k="items"]').value = its.map((x) => x.n).join('\n');
      d.querySelector('[data-k="by"]').value = f.by ? toInput(f.by) : '';
      d.querySelector('[data-k="note"]').value = f.note || '';
      d.querySelector('[data-save]').onclick = () => saveFood(i, d);
      const clr = d.querySelector('[data-clear]');
      if (clr) clr.onclick = () => {
        if (!confirm(`Remove the food menu for ${s.name}? Choices already made stay saved but are hidden.`)) return;
        store.set('food/' + i, null).then(() => say('foodMsg', 'Menu removed ✓', true)).catch((e) => say('foodMsg', 'Could not save: ' + e.message));
      };
      box.appendChild(d);
    });
  }
  function saveFood(i, d) {
    const v = (k) => d.querySelector(`[data-k="${k}"]`).value.trim();
    const lines = v('items').split('\n').map((x) => x.trim()).filter(Boolean).slice(0, 20);
    if (!lines.length && !v('sponsor')) { say('foodMsg', 'Add a sponsor or at least one menu item.'); return; }
    const old = {};
    Object.entries((food[i] && food[i].items) || {}).forEach(([k, it]) => { if (it && it.n) old[it.n.toLowerCase()] = k; });
    const items = {};
    lines.forEach((n, o) => { items[old[n.toLowerCase()] || 'm' + store.newKey().slice(-8)] = { n: n.slice(0, 40), o }; });
    const sponsor = v('sponsor').split('\n').map((x) => x.trim()).filter(Boolean).join(', ');
    const keep = food[i] || {};
    const next = { place: keep.place || null, at: keep.at || null, what: v('what') || null,
      items: Object.keys(items).length ? items : null, sponsor: sponsor || null, note: v('note') || null, by: Y.fromInput(v('by'), T.utcOffset) };
    store.set('food/' + i, next).then(() => say('foodMsg', 'Saved menu for ' + (keep.place || S[i].name) + ' ✓', true))
      .catch((e) => say('foodMsg', 'Could not save: ' + e.message));
  }

  // ---------- trip codes ----------
  // the three codes must differ, or a phone would get the wrong access
  const usedBy = (c, own) => ['codeInput', 'adminCodeInput', 'guestCodeInput'].some((id) => id !== own && $(id).value.trim().toUpperCase() === c);
  $('guestCodeSave').onclick = () => {
    const c = $('guestCodeInput').value.trim().toUpperCase().replace(/\s+/g, '');
    if (c.length < 5) { say('guestCodeMsg', 'Use at least 5 letters or numbers.'); return; }
    if (usedBy(c, 'guestCodeInput')) { say('guestCodeMsg', 'Use a different code from the other two.'); return; }
    store.set('secret/guestCode', c).then(() => { $('guestCodeInput').value = c; say('guestCodeMsg', 'Guest code saved ✓ Guests who already joined stay joined.', true); })
      .catch((e) => say('guestCodeMsg', 'Could not save: ' + e.message));
  };
  $('adminCodeSave').onclick = () => {
    const c = $('adminCodeInput').value.trim().toUpperCase().replace(/\s+/g, '');
    if (c.length < 5) { say('adminCodeMsg', 'Use at least 5 letters or numbers.'); return; }
    if (usedBy(c, 'adminCodeInput')) { say('adminCodeMsg', 'Use a different code from the other two.'); return; }
    store.set('secret/adminCode', c).then(() => { $('adminCodeInput').value = c; say('adminCodeMsg', 'Coordinator code saved ✓', true); })
      .catch((e) => say('adminCodeMsg', 'Could not save: ' + e.message));
  };
  $('codeSave').onclick = () => {
    const c = $('codeInput').value.trim().toUpperCase().replace(/\s+/g, '');
    if (c.length < 5) { say('codeMsg', 'Use at least 5 letters or numbers.'); return; }
    if (usedBy(c, 'codeInput')) { say('codeMsg', 'Use a different code from the other two.'); return; }
    store.set('secret/joinCode', c).then(() => { $('codeInput').value = c; say('codeMsg', 'Trip code saved ✓ Phones that already joined stay joined.', true); })
      .catch((e) => say('codeMsg', 'Could not save: ' + e.message));
  };

  // ---------- call everyone back ----------
  $('pushKey').value = localStorage.getItem('yatra-push-key') || '';
  $('pushKeySave').onclick = () => { localStorage.setItem('yatra-push-key', $('pushKey').value.trim()); say('callMsg', 'Key saved on this phone ✓', true); };
  const pushApi = (path, body) => {
    if (!PUSH.url) return Promise.reject(new Error('The push service is not set up yet (README → Bus-time notifications).'));
    const key = localStorage.getItem('yatra-push-key');
    if (!key) return Promise.reject(new Error('Enter the coordinator key under Notification settings first.'));
    return fetch(PUSH.url.replace(/\/$/, '') + path, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(Object.assign({ key }, body)),
    }).then(async (r) => { if (!r.ok) throw new Error(r.status === 403 ? 'Wrong coordinator key.' : await r.text()); return r.json(); });
  };
  $('callBtn').onclick = () => {
    const body = $('callText').value.trim();
    if (!body) return;
    if (!confirm('Send this alert to every phone now?\n\n' + body)) return;
    $('callBtn').disabled = true;
    pushApi('/send', { title: '🚌 Please return to the bus', body, alarm: true })
      .then((r) => say('callMsg', `Sent to ${r.sent} phone${r.sent === 1 ? '' : 's'} ✓` + (r.failed ? ` (${r.failed} failed)` : ''), true))
      .catch((e) => say('callMsg', e.message))
      .finally(() => { $('callBtn').disabled = false; });
  };
  $('pushCount').onclick = () => {
    pushApi('/count', {}).then((r) => say('callMsg', `${r.phones} phone${r.phones === 1 ? ' has' : 's have'} notifications on.`, true))
      .catch((e) => say('callMsg', e.message));
  };
})();
