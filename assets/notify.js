// Coordinators: send a notification to chosen swamis, or to everyone.
// A phone is linked to its swamis through claims/{uid}/{pid} (matched from the name entered on the phone);
// the push service knows which sign-ins (uid) turned on notifications and sends only to those phones.
(function () {
  const Y = window.Yatra, PUSH = window.PUSH_CONFIG || {};
  const $ = (id) => document.getElementById(id);
  const esc = (t) => String(t == null ? '' : t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const t12 = (ms) => new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: window.TRIP.tz });
  const box = $('notifyBox');
  if (!box || !Y.crew) return;

  const PRESETS = [
    { label: '🚌 Come to the bus', text: 'Please come back to the bus now 🙏', alarm: true },
    { label: '📞 Call a coordinator', text: 'Please call a coordinator as soon as you can.', alarm: true },
    { label: '🙋 We are looking for you', text: 'A coordinator is looking for you. Please come to the bus or call us.', alarm: true },
    { label: '🍛 Food is ready', text: 'Food is ready. Please come and eat 🙏', alarm: false },
  ];
  const ui = { to: 'some', picked: new Set(), reach: null, reachAt: 0, sending: false, log: [] };
  const crew = () => Y.crew.state;

  // who uses which phone: pid → [uid]
  function phonesOf() {
    const m = {};
    Object.entries(crew().claimsAll || {}).forEach(([uid, c]) => Object.keys(c || {}).forEach((p) => {
      if (Y.crew.linkFits((crew().profiles || {})[uid], p, crew().people || {})) (m[p] = m[p] || []).push(uid); // skip old test links
    }));
    return m;
  }
  const reachable = (uids) => (uids || []).filter((u) => ui.reach && ui.reach.uids[u]);

  async function loadReach(force) {
    if (!PUSH.url || (!force && Date.now() - ui.reachAt < 30000)) return;
    ui.reachAt = Date.now();
    try {
      const r = await Y.pushApi('/reach', { token: await Y.signInToken() });
      ui.reach = await r.json();
    } catch (e) { ui.reach = ui.reach || null; ui.reachErr = e.message; }
    renderList();
    renderSend();
  }

  function render() {
    box.innerHTML = `
      <h2>📣 Send a notification</h2>
      <div class="chips nf-to">
        <button type="button" class="chip ${ui.to === 'some' ? 'on' : ''}" data-to="some">Chosen swamis</button>
        <button type="button" class="chip ${ui.to === 'all' ? 'on' : ''}" data-to="all">Everyone</button>
      </div>
      <div class="nf-pick" ${ui.to === 'some' ? '' : 'hidden'}>
        <input class="find nf-find" type="search" placeholder="Search names">
        <div class="nf-sel small"></div>
        <div class="nf-list"></div>
      </div>
      <p class="small nf-all" ${ui.to === 'all' ? '' : 'hidden'}></p>
      <div class="nf-msg">
        <div class="chips nf-presets">${PRESETS.map((p, i) => `<button type="button" class="chip" data-preset="${i}">${esc(p.label)}</button>`).join('')}</div>
        <textarea id="nfText" rows="3" maxlength="240" placeholder="Type a message, or tap one above"></textarea>
        <label class="nf-alarm"><input type="checkbox" id="nfAlarm" checked> <span><b>Ring as an alarm</b> <span class="small">— loud, keeps showing until they tap it. Off: a normal notification.</span></span></label>
        <button type="button" class="btn primary nf-send" disabled>Send</button>
        <div class="nf-log small"></div>
      </div>`;
    box.querySelectorAll('[data-to]').forEach((b) => (b.onclick = () => { ui.to = b.dataset.to; render(); loadReach(); }));
    box.querySelectorAll('[data-preset]').forEach((b) => (b.onclick = () => {
      const p = PRESETS[+b.dataset.preset];
      $('nfText').value = p.text;
      $('nfAlarm').checked = p.alarm;
      renderSend();
    }));
    $('nfText').oninput = renderSend;
    box.querySelector('.nf-find').oninput = renderList;
    box.querySelector('.nf-send').onclick = send;
    renderList();
    renderSend();
    renderLog();
  }

  function renderList() {
    const list = box.querySelector('.nf-list');
    if (!list || ui.to !== 'some') return;
    const q = box.querySelector('.nf-find').value.trim().toLowerCase();
    const people = Object.entries(crew().people || {}).sort((a, b) => (a[1].o || 0) - (b[1].o || 0) || String(a[1].n).localeCompare(b[1].n));
    const ph = phonesOf();
    if (!people.length) { list.innerHTML = '<p class="small">Loading the traveller list…</p>'; return; }
    const row = ([pid, p]) => {
      const uids = ph[pid] || [], ok = reachable(uids).length > 0;
      const status = !ui.reach ? (uids.length ? '📱' : '') : ok ? '🔔' : uids.length ? '📱 notifications off' : 'not on the app';
      const hide = q && !String(p.n).toLowerCase().includes(q);
      return `<label class="nf-row ${ok ? '' : 'off'}" ${hide ? 'hidden' : ''}>
        <input type="checkbox" data-pid="${pid}" ${ui.picked.has(pid) ? 'checked' : ''} ${ok || !ui.reach ? '' : 'disabled'}>
        <span class="pn">${esc(p.n)}</span><span class="nf-st">${status}</span></label>`;
    };
    // reachable first, so the coordinator sees who can actually get it
    const can = people.filter(([pid]) => reachable(ph[pid]).length), cannot = people.filter(([pid]) => !reachable(ph[pid]).length);
    list.innerHTML = (ui.reach ? can : people).map(row).join('')
      + (ui.reach && cannot.length ? `<div class="nf-sub small">Can't get notifications yet (${cannot.length}) — call or WhatsApp them from Attendance</div>${cannot.map(row).join('')}` : '');
    list.querySelectorAll('input[data-pid]').forEach((c) => (c.onchange = () => {
      if (c.checked) ui.picked.add(c.dataset.pid); else ui.picked.delete(c.dataset.pid);
      renderSend();
    }));
    const sel = box.querySelector('.nf-sel');
    sel.innerHTML = ui.reach
      ? `🔔 ${can.length} of ${people.length} swamis can get notifications · ${ui.reach.phones} phone${ui.reach.phones === 1 ? '' : 's'} in all
         ${ui.picked.size ? ` · <button type="button" class="linklike" data-clear>clear ${ui.picked.size} chosen</button>` : ''}`
      : ui.reachErr ? `Could not reach the notification service (${esc(ui.reachErr)}). <button type="button" class="linklike" data-retry>Try again</button>` : 'Checking who can get notifications…';
    const clr = sel.querySelector('[data-clear]');
    if (clr) clr.onclick = () => { ui.picked.clear(); renderList(); renderSend(); };
    const rt = sel.querySelector('[data-retry]');
    if (rt) rt.onclick = () => { ui.reachErr = null; loadReach(true); };
  }

  function targets() { // the phones to send to, for the chosen swamis
    const ph = phonesOf(), uids = new Set();
    ui.picked.forEach((pid) => reachable(ph[pid]).forEach((u) => uids.add(u)));
    return [...uids];
  }

  function renderSend() {
    const btn = box.querySelector('.nf-send');
    if (!btn) return;
    const msg = $('nfText').value.trim();
    const all = box.querySelector('.nf-all');
    if (ui.to === 'all') {
      all.textContent = ui.reach ? `Goes to every phone that turned on notifications (${ui.reach.phones}).` : 'Goes to every phone that turned on notifications.';
      btn.textContent = ui.sending ? 'Sending…' : '📣 Send to everyone';
      btn.disabled = ui.sending || !msg;
      return;
    }
    const n = ui.picked.size, phones = targets().length;
    btn.textContent = ui.sending ? 'Sending…' : n ? `📣 Send to ${n} swami${n === 1 ? '' : 's'}${phones && phones !== n ? ` (${phones} phones)` : ''}` : 'Choose swamis above';
    btn.disabled = ui.sending || !msg || !phones;
  }

  async function send() {
    const msg = $('nfText').value.trim();
    if (!msg) return;
    const names = ui.to === 'all' ? 'everyone' : Y.crew.names([...ui.picked]).join(', ');
    const body = { token: await Y.signInToken(), title: '📣 From the coordinators', body: msg, alarm: $('nfAlarm').checked };
    if (ui.to === 'some') body.uids = targets();
    ui.sending = true;
    renderSend();
    try {
      const r = await (await Y.pushApi('/send', body)).json();
      const ok = r.sent || 0, bad = (r.failed || 0) + (r.removed || 0);
      ui.log.unshift({ at: Date.now(), to: names, msg, ok, bad });
      Y.toast(ok ? `Sent ✓ to ${ok} phone${ok === 1 ? '' : 's'}` : 'Not delivered to any phone', 5000);
      if (ok && ui.to === 'some') { ui.picked.clear(); $('nfText').value = ''; }
      loadReach(true);
    } catch (e) {
      Y.toast('Could not send: ' + e.message, 6000);
    }
    ui.sending = false;
    renderList();
    renderSend();
    renderLog();
  }

  function renderLog() {
    const el = box.querySelector('.nf-log');
    if (!el) return;
    el.innerHTML = ui.log.length ? '<b>Sent from this phone</b>' + ui.log.slice(0, 8).map((l) =>
      `<div class="nf-l">${t12(l.at)} → ${esc(l.to)}: “${esc(l.msg)}” — ${l.ok} delivered${l.bad ? `, ${l.bad} not reachable` : ''}</div>`).join('') : '';
  }

  render();
  Y.crew.onChange(() => { if (!box.closest('.view').hidden) renderList(); });
  window.addEventListener('yatra:view', (e) => { if (e.detail === 'notify') { renderList(); loadReach(); } });
  setInterval(() => { if (!box.closest('.view').hidden) loadReach(); }, 60000);
})();

// Coordinators: master switches for SOS and bus alerts. They apply to every phone; the database refuses new
// SOS alerts and the push service sends no bus alerts while a switch is off.
(function () {
  const Y = window.Yatra, box = document.getElementById('masterBox');
  if (!box || !Y.crew) return;
  const esc = (t) => String(t == null ? '' : t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const when = (ms) => new Date(ms).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZone: window.TRIP.tz });
  const ITEMS = [
    { k: 'sos', name: '🆘 SOS alerts', on: 'Swamis can send a help alert, and every phone rings.', off: 'Nobody can send a help alert, and no phone rings for one.', ask: 'Turn SOS off for everyone? Swamis will be told to call a coordinator or 911.' },
    { k: 'bus', name: '🚌 Bus alerts', on: 'Return-time reminders and the alarm go to every phone.', off: 'No reminders or alarm. Phones still show the return time.', ask: 'Turn bus alerts off for everyone? No phone will remind or ring at the return time.' },
  ];
  let asking = null, saving = null;
  function render() {
    const st = Y.crew.state;
    if (!st.admin) { box.innerHTML = ''; return; }
    const log = (st.settings || {}).log || {};
    box.innerHTML = '<h2>Master switches</h2><p class="small">These change it for everyone, not just this phone.</p>' + ITEMS.map((x) => {
      const on = Y.crew.isOn(x.k), l = log[x.k];
      return `<div class="alert-row"><div><b>${x.name}</b> <b class="ms-st ${on ? '' : 'off'}">${on ? 'On' : 'OFF'}</b>
          <div class="small">${on ? x.on : x.off}${l ? `<br>Turned ${on ? 'on' : 'off'} by ${esc(l.n)}, ${when(l.ts)}` : ''}</div></div>
        <label class="switch"><input type="checkbox" data-ms="${x.k}" aria-label="${x.name}" ${on ? 'checked' : ''} ${saving ? 'disabled' : ''}><span></span></label></div>
        ${asking === x.k ? `<div class="ms-ask"><div>${x.ask}</div><div class="row"><button type="button" class="btn primary" data-ms-off="${x.k}">Turn off</button><button type="button" class="btn" data-ms-keep>Keep on</button></div></div>` : ''}`;
    }).join('');
  }
  function save(k, on) {
    const me = Y.crew.state.me, n = (me ? `${me.f} ${me.l || ''}`.trim() : 'a coordinator').slice(0, 60);
    asking = null; saving = k;
    render();
    const slow = setTimeout(() => Y.toast('Not saved yet: waiting for a signal…', 6000), 6000);
    Y.store.update('settings', { [k]: on, ['log/' + k]: { n, ts: Date.now() } })
      .then(() => Y.toast(`${k === 'sos' ? 'SOS' : 'Bus'} alerts ${on ? 'on ✓' : 'off'} for everyone`, 5000))
      .catch((e) => Y.toast('Could not save: ' + e.message, 6000))
      .finally(() => { clearTimeout(slow); saving = null; render(); });
  }
  box.addEventListener('change', (e) => {
    const k = e.target.dataset.ms;
    if (!k) return;
    if (e.target.checked) save(k, true);
    else { asking = k; render(); } // turning off needs a second tap
  });
  box.addEventListener('click', (e) => {
    const off = e.target.closest('[data-ms-off]');
    if (off) save(off.dataset.msOff, false);
    else if (e.target.closest('[data-ms-keep]')) { asking = null; render(); }
  });
  Y.crew.onChange(render);
  render();
})();
