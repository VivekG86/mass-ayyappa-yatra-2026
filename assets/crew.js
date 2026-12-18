// Traveller features: join with the trip code, "who uses this phone", roll call and food orders.
// Data (trips/<id>/...):
//   people/{pid}: {n: name, o: order}            set by coordinators
//   members/{uid}: "<trip code>"                  written once when a phone joins
//   claims/{uid}/{pid}: true                      the people who use this phone
//   att/{stop}/{pid}: ms                          on the bus when leaving that stop
//   food/{stop}: {sponsor, note, by: ms, items: {id: {n, o}}}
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
    uid: null, admin: false, member: !!cache.member, joining: false, editingMine: false,
    people: cache.people || {}, mine: cache.mine || [], att: cache.att || {}, food: cache.food || {}, orders: cache.orders || {},
    progress: Y.normalize(cache.progress), rollStop: null, extra: {},
  };
  const listeners = [];
  Y.crew = {
    state: st,
    onChange(f) { listeners.push(f); },
    names: (pids) => pids.map((p) => (st.people[p] ? st.people[p].n : '?')),
    checkIn,
  };
  function changed() { renderAll(); listeners.forEach((f) => f(st)); }

  // ---------- connect ----------
  if (store.mode !== 'off') {
    store.on('progress', (p) => { st.progress = Y.normalize(p); cache.progress = p; saveCache(); changed(); });
    store.on('boardBy', (v) => { st.boardBy = v; changed(); });
    store.ready.then((uid) => {
      st.uid = uid;
      return store.isAdmin();
    }).then((admin) => {
      st.admin = admin;
      store.on('members/' + st.uid, (v) => {
        // coordinators are members automatically (in the demo you join with the code first, to see how it works)
        st.member = v != null || (st.admin && store.mode === 'live');
        cache.member = st.member;
        saveCache();
        if (st.member) subscribeCrew();
        changed();
      }, () => { st.member = st.admin; if (st.admin) subscribeCrew(); changed(); });
    }).catch((e) => console.warn('sign-in failed', e));
  }
  let subscribed = false;
  function subscribeCrew() {
    if (subscribed) return;
    subscribed = true;
    const keep = (k, transform) => store.on(k === 'mine' ? 'claims/' + st.uid : k, (v) => {
      st[k] = transform ? transform(v) : v || {};
      cache[k] = st[k];
      saveCache();
      changed();
    }, (e) => console.warn('read ' + k, e.message));
    keep('people');
    keep('mine', (v) => Object.keys(v || {}));
    keep('att');
    keep('food');
    keep('orders');
  }

  const people = () => Object.entries(st.people || {}).filter(([, p]) => p && p.n)
    .sort((a, b) => (a[1].o ?? 0) - (b[1].o ?? 0) || a[1].n.localeCompare(b[1].n));
  const mineValid = () => st.mine.filter((p) => st.people[p]);
  const canEdit = (pid) => st.admin || st.mine.includes(pid);

  // ---------- join / who uses this phone ----------
  function joinHtml(compact) {
    if (store.mode === 'off') {
      return `<div class="card join"><h2>For travellers on the bus</h2>
        <p class="small">Roll call, food orders and bus-time alarms switch on once the coordinators set up the free database (see README).
        Want to see how it works? <a href="?demo=1#${compact || 'bus'}">Open the demo</a>.</p></div>`;
    }
    if (!st.member) {
      return `<div class="card join"><h2>Travelling on the bus?</h2>
        <p class="small">Enter the trip code from the yatra WhatsApp group to see roll call and food orders.${store.mode === 'demo' ? ' (Demo code: <b>SARANAM</b>)' : ''}</p>
        <form class="join-form" data-join>
          <input name="code" autocomplete="off" autocapitalize="characters" placeholder="Trip code" required>
          <button class="btn primary" type="submit">Join</button>
        </form>
        <p class="warn" data-join-err></p></div>`;
    }
    const mine = mineValid();
    if (!mine.length || st.editingMine) {
      const list = people();
      if (!list.length) return `<div class="card join"><h2>Who uses this phone?</h2><p class="small">The coordinators haven't added the traveller list yet.</p></div>`;
      return `<div class="card join"><h2>Who uses this phone?</h2>
        <p class="small">Tick yourself and any family members you'll check in and order food for.</p>
        <input class="find" type="search" placeholder="Search names" data-who-find>
        <div class="who-list">${list.map(([pid, p]) => `<label data-name="${esc(p.n.toLowerCase())}"><input type="checkbox" value="${pid}" ${(st.pick || new Set(st.mine)).has(pid) ? 'checked' : ''}> ${esc(p.n)}</label>`).join('')}</div>
        <div class="row"><button type="button" class="btn primary" data-who-save>Save</button>${st.editingMine ? '<button type="button" class="btn" data-who-cancel>Cancel</button>' : ''}</div></div>`;
    }
    if (compact) return '';
    return `<div class="card join done"><div class="small">On this phone</div>
      <div class="mine-names">${Y.crew.names(mine).map(esc).join(', ')}</div>
      <div class="row"><button type="button" class="btn" data-who-edit>Change</button>
      ${st.admin ? '<a class="btn" href="tracker.html' + (store.mode === 'demo' ? '?demo=1' : '') + '">Coordinator tools →</a>' : ''}</div></div>`;
  }
  document.addEventListener('submit', (e) => {
    const f = e.target.closest('[data-join]');
    if (!f) return;
    e.preventDefault();
    const code = f.code.value.trim().toUpperCase();
    const errEl = f.parentElement.querySelector('[data-join-err]');
    errEl.textContent = '';
    const check = store.mode === 'demo' ? store.get('secret/joinCode').then((c) => { if (c !== code) throw new Error('permission'); }) : Promise.resolve();
    check.then(() => store.set('members/' + st.uid, code)).then(() => {
      st.member = true;
      subscribeCrew();
      changed();
    }).catch((err) => {
      errEl.textContent = /permission/i.test(err.message) ? 'That code is not right. Please check with the coordinators.' : 'Could not join: ' + err.message;
    });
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

  // ---------- roll call ----------
  function defaultRollStop() {
    const p = st.progress, cur = Y.currentStop(p, N), nx = Y.nextStop(p, N);
    if (st.boardBy && Date.now() < st.boardBy.at + 30 * 60000) return st.boardBy.i; // the stop we are about to leave
    if (cur >= 0) return cur;
    if (nx > 0) return nx;
    if (nx === -1) return N - 2;
    return 0;
  }
  function checkIn(stop, pids) {
    const list = pids || mineValid();
    if (!list.length) return Promise.reject(new Error('Pick who uses this phone first (Bus time tab).'));
    const o = {};
    list.forEach((p) => { o[p] = Date.now(); });
    return store.update('att/' + stop, o);
  }
  function renderRoll() {
    const box = $('rollBox');
    $('rollJoin').innerHTML = joinHtml('roll');
    if (store.mode === 'off' || !st.member) { box.innerHTML = ''; return; }
    const list = people();
    if (!list.length) { box.innerHTML = '<p class="small pad">No travellers yet. Coordinators add names on the coordinator page.</p>'; return; }
    const stop = st.rollStop == null ? defaultRollStop() : st.rollStop;
    const att = st.att[stop] || {};
    const here = list.filter(([pid]) => att[pid]), missing = list.filter(([pid]) => !att[pid]);
    const q = (box.querySelector('.find') || {}).value || '';
    const match = (p) => !q || p.n.toLowerCase().includes(q.toLowerCase());
    const row = ([pid, p], on) => `<button type="button" class="person ${on ? 'on' : ''} ${canEdit(pid) ? '' : 'ro'}" data-pid="${pid}" ${match(p) ? '' : 'hidden'}>
        <span class="tick">${on ? '✓' : ''}</span><span class="pn">${esc(p.n)}${st.mine.includes(pid) ? ' <em>you</em>' : ''}</span>
        <span class="pt">${on ? t12(att[pid]) : canEdit(pid) ? 'Tap when on bus' : ''}</span></button>`;
    const pct = Math.round((here.length / list.length) * 100);
    const focused = document.activeElement && document.activeElement.classList.contains('find') && box.contains(document.activeElement);
    box.innerHTML = `
      <div class="card roll-head">
        <label class="small">Boarding at</label>
        <select class="roll-stop">${S.slice(0, N - 1).map((s, i) => `<option value="${i}" ${i === stop ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select>
        <div class="roll-count ${missing.length ? '' : 'all'}"><b>${here.length}</b> of ${list.length} on the bus${missing.length ? ` · <span class="miss">${missing.length} missing</span>` : ' · everyone is here 🙏'}</div>
        <div class="bar"><i style="width:${pct}%"></i></div>
        ${mineValid().length && mineValid().some((p) => !att[p]) ? `<button type="button" class="big go roll-me">✅ We're on the bus (${mineValid().length})</button>` : ''}
        <p class="small">${st.admin ? 'Tap a name to mark them on the bus; tap again to undo.' : 'Tap your name when you are back on the bus. Coordinators can mark anyone.'}</p>
      </div>
      <input class="find" type="search" placeholder="Search ${list.length} names" value="${esc(q)}">
      ${missing.length ? `<h3 class="grp-h miss">Not on the bus yet (${missing.length})</h3><div class="plist">${missing.map((x) => row(x, false)).join('')}</div>` : ''}
      ${here.length ? `<h3 class="grp-h">On the bus (${here.length})</h3><div class="plist">${here.map((x) => row(x, true)).join('')}</div>` : ''}`;
    if (focused) { const f = box.querySelector('.find'); f.focus(); f.setSelectionRange(f.value.length, f.value.length); }
  }
  $('rollBox').addEventListener('change', (e) => {
    if (e.target.matches('.roll-stop')) { st.rollStop = +e.target.value; renderRoll(); }
  });
  $('rollBox').addEventListener('input', (e) => {
    if (!e.target.matches('.find')) return;
    const q = e.target.value.trim().toLowerCase();
    $('rollBox').querySelectorAll('.person').forEach((b) => { b.hidden = q && !b.querySelector('.pn').textContent.toLowerCase().includes(q); });
  });
  $('rollBox').addEventListener('click', (e) => {
    const stop = st.rollStop == null ? defaultRollStop() : st.rollStop;
    if (e.target.closest('.roll-me')) {
      checkIn(stop).then(() => Y.toast('Marked on the bus ✓')).catch((err) => Y.toast(err.message));
      return;
    }
    const b = e.target.closest('.person');
    if (!b) return;
    const pid = b.dataset.pid;
    if (!canEdit(pid)) { Y.toast('Only coordinators can mark other people'); return; }
    const on = st.att[stop] && st.att[stop][pid];
    store.set(`att/${stop}/${pid}`, on ? null : Date.now()).catch((err) => Y.toast('Could not save: ' + err.message));
    // show the change at once, even before the database answers (weak signal)
    st.att[stop] = Object.assign({}, st.att[stop], { [pid]: on ? undefined : Date.now() });
    if (on) delete st.att[stop][pid];
    renderRoll();
  });

  // ---------- food ----------
  const items = (f) => Object.entries((f && f.items) || {}).filter(([, it]) => it && it.n).sort((a, b) => (a[1].o ?? 0) - (b[1].o ?? 0));
  const closed = (f) => f && f.by && Date.now() > f.by;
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
    const lines = [`🍛 Food order — ${S[i].name}`, Y.fmtDay(S[i].arrive || S[i].depart, T.tz) + (S[i].arrive ? ', arriving ' + Y.fmtTime(S[i].arrive, T.tz) : '')];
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
    const stops = Object.keys(st.food || {}).map(Number).filter((i) => st.food[i] && items(st.food[i]).length).sort((a, b) => a - b);
    if (!stops.length) { box.innerHTML = '<p class="small pad">No food menus yet. Coordinators add the sponsor and menu for each temple on the coordinator page.</p>'; return; }
    const openNow = new Set([...box.querySelectorAll('details.food[open]')].map((d) => d.dataset.i));
    const firstOpen = stops.find((i) => st.progress.departed[i] == null) ?? stops[stops.length - 1];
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
      return `<details class="card food" data-i="${i}" ${open ? 'open' : ''}>
        <summary><div><div class="fs">${esc(S[i].name)}</div><div class="small">${Y.fmtDay(S[i].arrive || S[i].depart, T.tz)}${S[i].arrive ? ' · arrive ' + Y.fmtTime(S[i].arrive, T.tz) : ''}</div></div>
          <span class="fcount">${list.length - noAnswer.length}/${list.length}</span></summary>
        ${f.sponsor ? `<div class="sponsor">🙏 Sponsored by <b>${esc(f.sponsor)}</b></div>` : ''}
        ${f.note ? `<div class="small">${esc(f.note)}</div>` : ''}
        <div class="small ${isClosed ? 'warn' : ''}">${f.by ? (isClosed ? 'Orders closed ' : 'Choose by ') + dayT(f.by) : ''}</div>
        ${rows.length ? `<h3 class="grp-h">Your choice</h3>${rows.map(personRow).join('')}` : '<p class="small">Pick who uses this phone (Bus time tab) to choose food.</p>'}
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
    if (chip) {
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

  // ---------- render ----------
  function renderAll() {
    renderRoll();
    renderFood();
    const me = $('meCard');
    const h = joinHtml('');
    me.hidden = !h;
    if (h) me.outerHTML = h.replace('<div class="card join', '<div id="meCard" class="card join');
  }
  renderAll();
  setInterval(() => { if (document.body.dataset.view === 'food') renderFood(); }, 60000); // close orders on time
})();
