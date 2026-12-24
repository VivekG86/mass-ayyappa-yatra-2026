// Help (SOS): any swami or coordinator can send a help alert. Every phone with the app open rings loudly
// until someone answers; with phone notifications on, locked phones get a notification too.
// Data (trips/<id>/...):
//   help/{id}: {uid, n: name, p: person id, why, msg, ts, lat, lng, acc, acks: {uid: name}, done: {by, ts}}
//   helpPing/{id}: {ts}   public and nameless: tells the push service to notify every phone
(function () {
  const T = window.TRIP, Y = window.Yatra, store = Y.store;
  const PUSH = window.PUSH_CONFIG || {};
  const $ = (id) => document.getElementById(id);
  const esc = (t) => String(t == null ? '' : t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const t12 = (ms) => new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: T.tz });
  const ago = (ms) => { const m = Math.round((Date.now() - ms) / 60000); return m < 1 ? 'just now' : m < 60 ? m + ' min ago' : t12(ms); };
  const REASONS = ["I'm lost / can't find the bus", 'Medical help', 'Other'];
  const RECENT = 12 * 3600000; // alerts older than this are not shown

  const ACK = 'yatra-help-seen'; // alerts this phone has already answered (stops the ringing here)
  const seen = (() => { try { return JSON.parse(localStorage.getItem(ACK)) || {}; } catch (e) { return {}; } })();
  const markSeen = (id) => {
    seen[id] = Date.now();
    Object.keys(seen).forEach((k) => { if (Date.now() - seen[k] > 2 * 86400e3) delete seen[k]; });
    localStorage.setItem(ACK, JSON.stringify(seen));
  };

  const crew = () => Y.crew.state;
  let alerts = {}, listening = false, ringingId = null, armedUntil = 0, sosWas = true;
  const form = { why: '', msg: '', loc: true };
  const mine = () => crew().mine.filter((p) => crew().people[p]);
  const myName = () => {
    const n = Y.crew.names(mine()), me = crew().me;
    return n.length ? n.join(', ') : me ? `${me.f} ${me.l || ''}`.trim() : crew().admin ? 'A coordinator' : 'A swami';
  };
  const list = () => Object.entries(alerts || {}).filter(([, a]) => a && a.ts && Date.now() - a.ts < RECENT).sort((a, b) => b[1].ts - a[1].ts);
  const open = () => list().filter(([, a]) => !a.done);
  const mapLink = (a) => (a.lat != null ? `https://maps.google.com/?q=${a.lat},${a.lng}` : '');
  const phoneOf = (a) => (a.p && crew().phones ? crew().phones[a.p] : '');
  const tel = (n) => String(n).replace(/[^\d+]/g, '');

  Y.crew.onChange((st) => {
    if (st.member && !listening && store.mode !== 'off') {
      listening = true;
      store.on('help', (v) => { alerts = v || {}; render(); ring(); }, (e) => console.warn('help', e.message));
    }
    render();
    if (listening && sosWas !== Y.crew.isOn('sos')) { sosWas = Y.crew.isOn('sos'); ring(); } // the master switch changed
  });

  // ---------- the Help tab ----------
  function render() {
    const box = $('helpBox'), st = crew();
    if (store.mode === 'off' || !st.member) {
      $('helpJoin').innerHTML = Y.crew.joinHtml('help');
      box.innerHTML = '';
      badge();
      return;
    }
    $('helpJoin').innerHTML = '';
    const myOpen = open().find(([, a]) => a.uid === st.uid);
    const others = list().filter(([, a]) => a.uid !== st.uid || a.done);
    const armed = Date.now() < armedUntil;
    const sosOn = Y.crew.isOn('sos');
    // keep what is being typed when an update redraws the tab
    const msgEl = box.querySelector('.help-msg');
    if (msgEl) form.msg = msgEl.value;
    const typing = document.activeElement === msgEl;

    box.innerHTML = (myOpen ? mineCard(myOpen) : !sosOn ? `
      <div class="card sos sos-off">
        <h2>🔕 SOS alerts are switched off</h2>
        <p>Need help? Call a coordinator or your group leader.</p>
        ${st.admin ? '<p class="small">Turn SOS back on in the <a href="#notify">Notification</a> tab.</p>' : ''}
        <div class="sos-911">Emergency? <a href="tel:911">📞 Call 911</a></div>
      </div>` : `
      <div class="card sos">
        <h2>Need help?</h2>
        <p class="small">Sends an alert to <b>all coordinators and swamis</b>. Their phones ring until someone answers.</p>
        <div class="chips why">${REASONS.map((r) => `<button type="button" class="chip ${form.why === r ? 'on' : ''}" data-why="${esc(r)}">${esc(r)}</button>`).join('')}</div>
        <textarea class="help-msg" rows="2" maxlength="300" placeholder="Anything else? Where are you? (optional)">${esc(form.msg)}</textarea>
        <label class="help-loc"><input type="checkbox" ${form.loc ? 'checked' : ''} data-loc> Share my location with the alert</label>
        <button type="button" class="sos-btn ${armed ? 'armed' : ''}" data-sos>${armed ? 'Tap again to send to everyone' : '🆘 Send help alert'}</button>
        <div class="small">Sending as <b>${esc(myName())}</b>${mine().length ? '' : ' — pick your name on the <a href="#bus">Yatra info</a> tab so people know who it is'}.</div>
        <div class="sos-911">Emergency? <a href="tel:911">📞 Call 911</a> first.</div>
      </div>`)
      + (others.length ? `<h3 class="grp-h">Help alerts</h3>${others.map(alertCard).join('')}` : '');
    if (typing) { const m = box.querySelector('.help-msg'); if (m) { m.focus(); m.setSelectionRange(m.value.length, m.value.length); } }
    badge();
  }
  function who(a) {
    const acks = Object.values(a.acks || {});
    return acks.length ? `<div class="small">On the way: <b>${acks.map(esc).join(', ')}</b></div>` : '<div class="small warn">No one has answered yet</div>';
  }
  function mineCard([id, a]) {
    return `<div class="card sos sent" data-id="${id}">
      <h2>🆘 Help alert sent</h2>
      <div>${esc(a.why || 'Help needed')}${a.msg ? ' — ' + esc(a.msg) : ''}</div>
      <div class="small">Sent ${ago(a.ts)}${a.lat != null ? ' · location shared' : ''}</div>
      ${who(a)}
      <div class="row"><button type="button" class="btn" data-ok="${id}">✓ I'm OK now — cancel the alert</button></div>
      <div class="sos-911">Emergency? <a href="tel:911">📞 Call 911</a></div>
    </div>`;
  }
  function alertCard([id, a]) {
    const st = crew(), ph = phoneOf(a), acked = a.acks && a.acks[st.uid];
    return `<div class="card help-card ${a.done ? 'done' : ''}" data-id="${id}">
      <div class="hc-top"><b>${esc(a.n)}</b><span class="small">${ago(a.ts)}</span></div>
      <div>${esc(a.why || 'Needs help')}${a.msg ? ' — ' + esc(a.msg) : ''}</div>
      ${mapLink(a) ? `<a class="small" href="${mapLink(a)}" target="_blank" rel="noopener">📍 Open their location in Maps</a>` : '<div class="small">No location shared</div>'}
      ${a.done ? `<div class="small ok-msg">✓ Resolved${a.done.by ? ' by ' + esc(a.done.by) : ''} at ${t12(a.done.ts)}</div>` : who(a)}
      ${a.done ? '' : `<div class="row">
        ${acked ? '' : `<button type="button" class="btn primary" data-go="${id}">✋ I'm on my way</button>`}
        ${st.admin && ph ? `<a class="btn" href="tel:${esc(tel(ph))}">📞 Call</a>` : ''}
        ${st.admin ? `<button type="button" class="btn" data-done="${id}">✓ Resolved</button>` : ''}
      </div>`}
    </div>`;
  }
  function badge() {
    const n = crew().member ? open().filter(([, a]) => a.uid !== crew().uid).length : 0;
    const b = document.querySelector('.nav-help');
    if (b) { b.classList.toggle('has', n > 0); b.dataset.n = n || ''; }
  }
  setInterval(() => { if (document.body.dataset.view === 'help' && document.activeElement?.className !== 'help-msg') render(); }, 30000);

  // ---------- sending ----------
  function send() {
    const st = crew();
    if (!Y.crew.isOn('sos')) { render(); return; }
    const id = store.newKey();
    const a = { uid: st.uid, n: myName().slice(0, 60), ts: Date.now() };
    if (mine()[0]) a.p = mine()[0];
    if (form.why) a.why = form.why;
    const msg = (form.msg || '').trim().slice(0, 300);
    if (msg) a.msg = msg;
    alerts = Object.assign({}, alerts, { [id]: a });
    form.msg = ''; form.why = '';
    render();
    store.set('help/' + id, a).then(() => {
      Y.toast('Help alert sent to everyone 🙏', 6000);
      const ts = window.firebase && firebase.database ? firebase.database.ServerValue.TIMESTAMP : Date.now();
      return store.set('helpPing/' + id, { ts }).then(() => {
        if (PUSH.url) fetch(PUSH.url.replace(/\/$/, '') + '/help', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id }) }).catch(() => {});
      }).catch(() => {});
    }).catch((e) => { delete alerts[id]; render(); Y.toast('Could not send: ' + e.message + ' — please call a coordinator', 10000); });
    if (form.loc && navigator.geolocation) {
      navigator.geolocation.getCurrentPosition((p) => {
        store.update('help/' + id, { lat: +p.coords.latitude.toFixed(6), lng: +p.coords.longitude.toFixed(6), acc: Math.round(p.coords.accuracy) }).catch(() => {});
      }, () => Y.toast('Location not shared (permission off) — the alert was still sent'), { enableHighAccuracy: true, timeout: 20000, maximumAge: 60000 });
    }
  }
  function goHelp(id) {
    markSeen(id);
    stopRing(id);
    store.set(`help/${id}/acks/${crew().uid}`, myName().slice(0, 60)).then(() => Y.toast('They will see that you are on your way 🙏'))
      .catch((e) => Y.toast('Could not save: ' + e.message));
  }
  function resolve(id) {
    markSeen(id);
    stopRing(id);
    store.set(`help/${id}/done`, { by: myName().slice(0, 60), ts: Date.now() }).catch((e) => Y.toast('Could not save: ' + e.message));
  }

  $('helpBox').addEventListener('click', (e) => {
    const t = e.target;
    const why = t.closest('[data-why]');
    if (why) { form.why = form.why === why.dataset.why ? '' : why.dataset.why; render(); return; }
    if (t.closest('[data-sos]')) {
      if (Date.now() < armedUntil) { armedUntil = 0; send(); return; }
      armedUntil = Date.now() + 5000; // two taps, so a pocket tap doesn't send an alert
      render();
      setTimeout(render, 5100);
      return;
    }
    const ok = t.closest('[data-ok]');
    if (ok) { resolve(ok.dataset.ok); return; }
    const go = t.closest('[data-go]');
    if (go) { goHelp(go.dataset.go); return; }
    const done = t.closest('[data-done]');
    if (done) resolve(done.dataset.done);
  });
  $('helpBox').addEventListener('change', (e) => { if (e.target.matches('[data-loc]')) form.loc = e.target.checked; });
  $('helpBox').addEventListener('input', (e) => { if (e.target.matches('.help-msg')) form.msg = e.target.value; });

  // ---------- ringing on everyone else's phone ----------
  function ring() {
    const st = crew();
    const due = !Y.crew.isOn('sos') ? [] : open().filter(([id, a]) => a.uid !== st.uid && !seen[id] && !(a.acks && a.acks[st.uid]));
    if (ringingId && !due.some(([id]) => id === ringingId)) stopRing(ringingId); // answered or resolved
    if (!due.length) { badge(); return; }
    const [id, a] = due[0];
    showAlarm(id, a);
    if (ringingId !== id) {
      ringingId = id;
      if (Y.sound) Y.sound.ring();
      clearTimeout(ring.t);
      ring.t = setTimeout(() => Y.sound && Y.sound.stop(), 3 * 60000);
    }
  }
  function showAlarm(id, a) {
    const st = crew(), ph = phoneOf(a);
    $('helpTitle').textContent = `${a.n} needs help`;
    $('helpBody').innerHTML = `${esc(a.why || 'Help needed')}${a.msg ? '<br>“' + esc(a.msg) + '”' : ''}<br><span class="small">${ago(a.ts)}</span>
      ${mapLink(a) ? `<br><a href="${mapLink(a)}" target="_blank" rel="noopener">📍 Open their location in Maps</a>` : ''}`;
    $('helpActions').innerHTML = `<button type="button" class="big" data-go="${id}">✋ I'm on my way</button>
      ${st.admin && ph ? `<a class="btn" href="tel:${esc(tel(ph))}">📞 Call ${esc(a.n)}</a>` : ''}
      <button type="button" class="btn" data-seen="${id}">Seen — stop the sound</button>`;
    $('helpAlarm').hidden = false;
  }
  function stopRing(id) {
    if (id && ringingId && id !== ringingId) return;
    ringingId = null;
    if (Y.sound) Y.sound.stop();
    $('helpAlarm').hidden = true;
    setTimeout(ring, 300); // another alert may be waiting
  }
  $('helpAlarm').addEventListener('click', (e) => {
    const go = e.target.closest('[data-go]');
    if (go) { goHelp(go.dataset.go); return; }
    const s = e.target.closest('[data-seen]');
    if (s) { markSeen(s.dataset.seen); stopRing(s.dataset.seen); render(); }
  });

  render();
})();
