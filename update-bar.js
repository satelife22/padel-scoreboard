/*
 * The "new version" bar at the bottom of the page. Every few minutes this reads the page
 * again and compares its <meta name="app-version"> with the one that's running. That
 * number is worked out from the files themselves by tests/version.test.js.
 */
window.UpdateBar = (function () {
  'use strict';
  const CHECK_MS = 5 * 60 * 1000, FIRST_CHECK_MS = 5000;
  const running = (document.querySelector('meta[name=app-version]') || {}).content;
  let hooks = { midMatch: () => false, saving: () => false }, found = false, checkedAt = 0, bar = null, updating = false;

  async function check() {
    if (found || document.hidden || !running) return;
    checkedAt = Date.now();
    try {
      const r = await fetch(location.pathname + '?check=' + checkedAt, { cache: 'no-store' });
      const m = r.ok && /<meta name="app-version" content="([^"]+)"/.exec(await r.text());
      if (m && m[1] !== running) { found = true; show(); }
    } catch (err) { /* offline: try again later */ }
  }
  // Never over a score while a match is being played on this screen.
  function show() {
    if (!found) return;
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'updateBar';
      bar.setAttribute('role', 'status');
      bar.innerHTML = '<span>A new version is ready.</span><button type="button">Update now</button>';
      bar.querySelector('button').addEventListener('click', e => { e.stopPropagation(); update(); });
      document.body.appendChild(bar);
    }
    document.body.classList.toggle('updateReady', !hooks.midMatch());
  }
  async function update() {
    if (updating) return;
    updating = true;
    const text = bar.querySelector('span'), button = bar.querySelector('button');
    button.disabled = true; text.textContent = 'Updating…';
    // Let the last score reach the database first.
    for (let i = 0; i < 50 && hooks.saving(); i++) await new Promise(done => setTimeout(done, 100));
    // Replace this device's stored copy, or it could open the old page again.
    try { const r = await fetch(location.pathname + location.search, { cache: 'reload' }); if (!r.ok) throw new Error(r.status); }
    catch (err) { text.textContent = 'Couldn’t update. Check the connection and try again.'; button.disabled = false; updating = false; return; }
    location.reload();
  }
  return {
    init(h) {
      hooks = h;
      setTimeout(check, FIRST_CHECK_MS);
      setInterval(() => { if (Date.now() - checkedAt >= CHECK_MS) check(); show(); }, 2000);
      document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - checkedAt > 30000) check(); });
    }
  };
})();
