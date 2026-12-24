// One tab at a time. The tab opened last is the active one; older tabs of the same page move to paused.html,
// which stops everything in them (alarms, live updates, location sharing) until "Use here" is tapped.
// The app and the coordinator tools count separately, so the bus phone can have one of each open.
// Tabs talk through localStorage: a write is announced to every other tab of the same browser.
(function () {
  const page = /tracker\.html$/.test(location.pathname) ? 'tracker' : 'app';
  const KEY = 'yatra-tab-' + page, ASK = KEY + '-ask';
  const id = Math.random().toString(36).slice(2);
  const read = (s) => { try { return JSON.parse(s) || { ts: 0 }; } catch (e) { return { ts: 0 }; } };
  const stored = () => { try { return read(localStorage.getItem(KEY)); } catch (e) { return { ts: 0 }; } };
  const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage blocked: every tab runs */ } };
  let mine = 0, left = false; // mine = 0: opened in the background, not looked at yet

  function claim() {
    mine = Math.max(Date.now(), stored().ts + 1);
    write(KEY, { id, ts: mine });
  }
  function yieldTo(c) {
    if (left || !c.id || c.id === id || c.ts <= mine) return;
    left = true;
    location.replace('paused.html#' + page);
  }
  window.addEventListener('storage', (e) => {
    if (e.key === KEY && e.newValue) yieldTo(read(e.newValue));
    // a tab opened in the background asks whether another one is active: answer by claiming again
    if (e.key === ASK && mine && !left) claim();
  });
  function seen() {
    if (left || document.visibilityState !== 'visible') return;
    if (!mine) claim(); else yieldTo(stored()); // the phone may have frozen this tab while another one took over
  }
  document.addEventListener('visibilitychange', seen);
  window.addEventListener('pageshow', seen);
  if (document.visibilityState === 'visible') claim();
  else write(ASK, { id, ts: Date.now() });
})();
