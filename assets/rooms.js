// Roommates at the hotel. Swamis see their own room only; coordinators see every room and enter the room numbers.
//   rooms/{id}:   {n: "Room 1", o: order, no: "412", p: {pid: name}, x: "Driver 1"}   coordinators only
//   myRoom/{pid}: {n, no, w: {pid: name}}   the same room, copied for each person: readable only by the phone that logged in as them
(function () {
  const Y = window.Yatra, store = Y.store, S = window.TRIP.stops;
  const box = document.getElementById('roomsBox');
  if (!box || !Y.crew || store.mode === 'off') return;
  const esc = (t) => String(t == null ? '' : t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const st = Y.crew.state;
  const CACHE = 'yatra-rooms'; // kept on the phone, so the room shows without signal
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(CACHE)) || {}; } catch (e) { /* none */ }
  let rooms = saved.rooms || null;
  const my = saved.my || {}, subs = {};
  const keepCopy = () => { try { localStorage.setItem(CACHE, JSON.stringify({ rooms, my })); } catch (e) { /* full */ } };

  let watching = false, reads = {};
  function connect() {
    if (st.admin) {
      if (watching) return;
      watching = true;
      store.on('rooms', (v) => { rooms = v || {}; keepCopy(); render(); }, () => {});
      return;
    }
    if (!st.member) { // a guest, or a phone that lost access: nothing stays behind
      Object.keys(subs).forEach((p) => { subs[p](); delete subs[p]; });
      if (st.visitor) localStorage.removeItem(CACHE);
      return;
    }
    Object.keys(subs).filter((p) => !st.mine.includes(p)).forEach((p) => { subs[p](); delete subs[p]; delete my[p]; keepCopy(); });
    st.mine.filter((p) => !subs[p]).forEach(watchMine);
  }
  function watchMine(pid) {
    subs[pid] = store.on('myRoom/' + pid, (v) => { reads[pid] = 0; my[pid] = v || {}; keepCopy(); render(); }, () => {
      // right after joining, the server may not know this phone's name yet: try again a few times
      reads[pid] = (reads[pid] || 0) + 1;
      if (reads[pid] < 6) setTimeout(() => { if (subs[pid]) { subs[pid](); watchMine(pid); } }, 800 * reads[pid]);
    });
  }

  const hotel = S.find((s) => s.icon === '🏨');
  const hotelHtml = hotel ? `<p class="small">🏨 ${esc(hotel.name)}<br><a href="https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(hotel.address || hotel.city)}" target="_blank" rel="noopener">📍 ${esc(hotel.address || hotel.city)}</a></p>` : '';
  const nameOf = (pid, n) => (st.people[pid] ? st.people[pid].n : n);

  function render() {
    connect();
    if (st.admin) renderAll(); else renderMine();
  }
  function renderMine() {
    const seen = new Set();
    const cards = st.mine.map((pid) => {
      const r = my[pid];
      if (!r || !r.n || seen.has(r.n)) return '';
      seen.add(r.n);
      const list = Object.entries(r.w || {}), others = list.filter(([p]) => !st.mine.includes(p));
      return `<div class="card rm"><div class="label">${esc(r.n)} on the list</div>
        <div class="rm-no">${r.no ? `Room ${esc(r.no)}` : 'Room number not given yet'}</div>
        ${r.no ? '' : '<p class="small">The coordinators add it at check-in. It will show here.</p>'}
        <h3>${others.length ? 'Your roommates' : 'You have this room to yourself'}</h3>
        <ul class="rm-list">${others.map(([p, n]) => `<li>${esc(nameOf(p, n))}</li>`).join('')}</ul>
        ${st.mine.length > 1 || others.length === list.length ? '' : `<p class="small">You: ${esc(list.filter(([p]) => st.mine.includes(p)).map(([p, n]) => nameOf(p, n)).join(', '))}</p>`}
      </div>`;
    }).join('');
    box.innerHTML = hotelHtml + (cards || '<div class="card"><p class="small">Your room is not on the list yet. Please ask a coordinator.</p></div>');
  }

  // ---------- coordinators: every room, with a box for the hotel's room number ----------
  function renderAll() {
    if (box.contains(document.activeElement) && document.activeElement.matches('input')) return; // a number is being typed
    const list = Object.entries(rooms || {}).sort((a, b) => (a[1].o || 0) - (b[1].o || 0));
    if (!list.length) { box.innerHTML = `<p class="small">${rooms ? 'No rooms yet.' : 'Loading…'}</p>`; return; }
    const done = list.filter(([, r]) => r.no).length;
    const placed = new Set(list.flatMap(([, r]) => Object.keys(r.p || {})));
    const without = Object.entries(st.people || {}).filter(([pid, p]) => p && p.n && !placed.has(pid)).map(([, p]) => p.n);
    box.innerHTML = hotelHtml + `<p class="small"><b>${done} of ${list.length}</b> room numbers entered. Type a number: it is saved when you leave the box, and shows on those swamis' phones.</p>
      ${without.length ? `<div class="card"><b class="warn">Without a room (${without.length})</b><div class="small">${without.map(esc).join(', ')}</div></div>` : ''}
      ${list.map(([id, r]) => `<div class="card rm"><div class="rm-top"><h3>${esc(r.n)}</h3>
        <label class="small">Room no. <input data-room="${esc(id)}" value="${esc(r.no || '')}" maxlength="12" autocomplete="off" enterkeyhint="done" placeholder="—"></label></div>
        <ul class="rm-list">${Object.entries(r.p || {}).map(([p, n]) => `<li class="${st.mine.includes(p) ? 'me' : ''}">${esc(nameOf(p, n))}</li>`).join('')}${r.x ? `<li>${esc(r.x)}</li>` : ''}</ul></div>`).join('')}`;
  }
  box.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('[data-room]')) e.target.blur(); });
  box.addEventListener('focusout', (e) => { if (e.target.matches('[data-room]')) setTimeout(render, 0); }); // show updates that waited
  box.addEventListener('change', (e) => {
    const inp = e.target.closest('[data-room]');
    if (!inp) return;
    const id = inp.dataset.room, r = rooms[id], no = inp.value.trim().slice(0, 12);
    const up = { [`rooms/${id}/no`]: no || null };
    Object.keys(r.p || {}).forEach((pid) => { up[`myRoom/${pid}/no`] = no || null; }); // all or nothing, in one write
    store.update('', up).then(() => Y.toast(no ? `${r.n}: number ${no} saved ✓` : `${r.n}: number removed`))
      .catch((err) => Y.toast('Could not save: ' + err.message, 6000));
  });

  Y.crew.onChange(render);
  window.addEventListener('yatra:view', (e) => { if (e.detail === 'rooms') render(); });
  render();
})();
