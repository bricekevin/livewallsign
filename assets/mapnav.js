/* livewallsign.com: the Map button in the title bar.
 * Opens /map/ (assets/map.js) over the page instead of leaving it: a circle grows out
 * of the button to fill the screen, with the globe inside (an iframe of /map/?embed).
 * On a mountain's own page the globe opens on that mountain. Close, Escape or the
 * browser's Back shrink it back into the button. A modified click (new tab) and a
 * browser without clip-path just follow the link. No dependencies. */
(function () {
  var a = document.querySelector('[data-map-open]');
  if (!a) return;
  if (document.querySelector('[data-explore]')) {
    // already on /map/: the button only brings the globe back into view
    a.addEventListener('click', function (e) { e.preventDefault(); window.scrollTo({ top: 0, behavior: 'smooth' }); });
    return;
  }
  if (!(window.CSS && CSS.supports && CSS.supports('clip-path', 'circle(1px at 1px 1px)'))) return;
  var html = document.documentElement, ov = null, pushed = false;

  function open() {
    if (ov) return;
    var r = a.getBoundingClientRect();
    ov = document.createElement('div');
    ov.className = 'map-ov';
    ov.style.setProperty('--x', r.left + r.width / 2 + 'px');
    ov.style.setProperty('--y', r.top + r.height / 2 + 'px');
    var f = document.createElement('iframe');
    var slug = html.getAttribute('data-mountain');
    f.src = a.href + (a.href.indexOf('?') < 0 ? '?' : '&') + 'embed=1' + (slug ? '#' + slug : '');
    f.title = 'Every mountain we make, on a globe';
    f.setAttribute('allow', 'fullscreen');
    ov.appendChild(f);
    document.body.appendChild(ov);
    html.classList.add('map-open');
    a.setAttribute('aria-expanded', 'true');
    // the circle grows on the next frame, once the start state has painted
    requestAnimationFrame(function () { requestAnimationFrame(function () { ov && ov.classList.add('in'); }); });
    f.addEventListener('load', function () { try { f.contentWindow.focus(); } catch (e) { console.warn('map: cannot focus the globe', e); } });
    if (!pushed && history.pushState) { history.pushState({ lwsMap: 1 }, ''); pushed = true; }
    if (window.gtag) window.gtag('event', 'open_map', { page_kind: html.getAttribute('data-kind') || '' });
  }

  function close() {
    if (!ov) return;
    var el = ov;
    ov = null;
    el.classList.remove('in');
    a.setAttribute('aria-expanded', 'false');
    var done = function () { if (el.parentNode) el.parentNode.removeChild(el); html.classList.remove('map-open'); };
    el.addEventListener('transitionend', done, { once: true });
    setTimeout(done, 900);  // reduced motion has no transition to end
    a.focus();
  }

  function back() {
    // the overlay holds one history entry: Back (or Close) pops it, popstate closes
    if (pushed) history.back(); else close();
  }

  a.setAttribute('aria-expanded', 'false');
  a.addEventListener('click', function (e) {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button) return;
    e.preventDefault();
    open();
  });
  window.addEventListener('popstate', function () { pushed = false; close(); });
  window.addEventListener('message', function (e) {
    if (e.origin === location.origin && e.data && e.data.lws === 'map:close') back();
  });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && ov) back(); });
})();
