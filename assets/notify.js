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
    Object.entries(crew().claimsAll || {}).forEach(([uid, c]) => Object.keys(c || {}).forEach((p) => (m[p] = m[p] || []).push(uid)));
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
