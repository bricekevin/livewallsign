/* livewallsign.com live lights.
 * The page arrives lit with the status snapshot it was built from. This re-reads
 * /status.json (our backend's normalised lift status, refreshed through the day by
 * site/refresh_status.sh) once a minute and relights every [data-live] block:
 *   [data-i]     an LED, indexed into resorts[slug].leds (a board's LED chain)
 *   [data-l]     a lift, indexed into resorts[slug].lifts ([name, status])
 *   [data-count] the number of lifts in one status
 *   [data-read]  when the snapshot was read ("4 min ago")
 * It also cross-fades the hero .stage between boards. No dependencies. */
(function () {
  var root = document.documentElement.getAttribute('data-root') || '/';
  var WORD = { open: 'Open', hold: 'Hold', closed: 'Closed', unknown: 'No data' };

  function ago(iso) {
    var m = Math.round((Date.now() - Date.parse(iso)) / 60000);
    if (m < 1) return 'just now';
    if (m < 60) return m + ' min ago';
    var h = Math.round(m / 60);
    if (h < 48) return h + ' h ago';
    return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }

  function paint(el, st) {
    if (el.className.indexOf('s-' + st) >= 0) return;
    el.className = el.className.replace(/\bs-\w+/, '').trim() + ' s-' + st;
    var w = el.querySelector('.st');
    if (w) w.textContent = WORD[st] || st;
  }

  function apply(s) {
    var blocks = document.querySelectorAll('[data-live]');
    for (var b = 0; b < blocks.length; b++) {
      var el = blocks[b], r = s.resorts[el.getAttribute('data-live')];
      if (!r) continue;
      var leds = el.querySelectorAll('[data-i]');
      for (var i = 0; i < leds.length; i++) paint(leds[i], r.leds[+leds[i].getAttribute('data-i')] || 'unknown');
      var lifts = el.querySelectorAll('[data-l]');
      for (var j = 0; j < lifts.length; j++) {
        var row = r.lifts[+lifts[j].getAttribute('data-l')];
        paint(lifts[j], row ? row[1] : 'unknown');
      }
      var counts = el.querySelectorAll('[data-count]');
      for (var k = 0; k < counts.length; k++) {
        var want = counts[k].getAttribute('data-count'), n = 0;
        for (var q = 0; q < r.lifts.length; q++) if (r.lifts[q][1] === want) n++;
        counts[k].textContent = n;
      }
    }
    var reads = document.querySelectorAll('[data-read]');
    for (var t = 0; t < reads.length; t++) {
      reads[t].setAttribute('datetime', s.read_at);
      reads[t].textContent = ago(s.read_at);
    }
  }

  function load() {
    // One URL per minute: Pages' CDN serves it fresh without a request per visitor-second.
    fetch(root + 'status.json?m=' + Math.floor(Date.now() / 60000))
      .then(function (r) { if (!r.ok) throw new Error('status.json ' + r.status); return r.json(); })
      .then(apply)
      .catch(function (e) { console.warn('live status: keeping the lights this page was built with', e); });
  }

  // Each board holds HOLD ms, fades out, the globe (globe.js) turns to the next mountain
  // on "stage:change", and the next board fades in GAP ms later.
  var HOLD = 10000, GAP = 1500;
  function rotate() {
    var stages = document.querySelectorAll('.stage');
    for (var s = 0; s < stages.length; s++) {
      (function (st) {
        var slides = st.querySelectorAll('.slide');
        if (slides.length < 2) return;
        var on = 0;
        setInterval(function () {
          if (document.hidden) return;
          var from = on;
          slides[from].classList.remove('on');
          on = (on + 1) % slides.length;
          st.dispatchEvent(new CustomEvent('stage:change', { detail: { from: from, to: on } }));
          setTimeout(function () { slides[on].classList.add('on'); }, GAP);
        }, HOLD + GAP);
      })(stages[s]);
    }
  }

  function start() {
    if (document.querySelector('[data-live],[data-read]')) {
      load();
      setInterval(load, 60000);
    }
    if (!window.matchMedia || !window.matchMedia('(prefers-reduced-motion: reduce)').matches) rotate();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
