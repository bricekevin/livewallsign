/* livewallsign.com /try-your-mountain/: a sample live lift map of any mountain.
 * Runs entirely in the visitor's browser, no backend:
 *   1. Nominatim (OpenStreetMap search) finds the place the visitor typed;
 *   2. Overpass reads the lifts (aerialway=*) and downhill runs (piste:type=downhill)
 *      mapped around it;
 *   3. it draws them as a dark board, uphill up (the way our signs hang), with a
 *      glowing LED at the top of every lift in SAMPLE colours (never live status).
 * It ends in "Request this mountain": a mailto that tells us the demand.
 * Nominatim is only queried on submit (its policy forbids autocomplete). No dependencies. */
(function () {
  var form = document.getElementById('try-form');
  if (!form) return;
  var $ = function (id) { return document.getElementById(id); };
  var input = $('try-q'), msg = $('try-msg'), alts = $('try-alt'), board = $('try-board');
  var stats = $('try-stats'), cta = $('try-cta'), req = $('try-req'), ours = $('try-ours');
  var liftsSec = $('try-lifts'), liftList = $('try-lift-list'), liftHead = $('try-lift-head');
  var OURS = JSON.parse(form.getAttribute('data-ours') || '{}');
  var INBOX = form.getAttribute('data-inbox');
  var OVERPASS = [
    'https://overpass-api.de/api/interpreter',
    'https://maps.mail.ru/osm/tools/overpass/api/interpreter'
  ];
  var LIFT_TYPES = 'cable_car|gondola|mixed_lift|chair_lift|drag_lift|t-bar|j-bar|platter|rope_tow|magic_carpet';
  var SKI = { winter_sports: 3, sports_centre: 2, peak: 1 };
  var WORD = { open: 'Open', hold: 'Hold', closed: 'Closed' };
  var NS = 'http://www.w3.org/2000/svg';
  var state = null, seq = 0;

  function say(t, err) { msg.textContent = t; msg.className = 'try-msg' + (err ? ' try-err' : ''); }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function track(ev, p) { if (typeof window.gtag === 'function') window.gtag('event', ev, p); }
  function norm(s) { return s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); }

  function fetchJson(url, opts, ms) {
    var ctl = typeof AbortController === 'function' ? new AbortController() : null;
    var t = ctl && setTimeout(function () { ctl.abort(); }, ms);
    if (ctl) opts.signal = ctl.signal;
    return fetch(url, opts).then(function (r) {
      if (!r.ok) throw new Error(url + ' ' + r.status);
      return r.json();
    }).finally(function () { if (t) clearTimeout(t); });
  }

  // The place: ski areas first, then whatever Nominatim ranked highest.
  function search(q) {
    var u = 'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=8&q=' + encodeURIComponent(q);
    return fetchJson(u, { headers: { 'Accept-Language': 'en' } }, 15000).then(function (rs) {
      return rs.map(function (r, i) { return { r: r, k: (SKI[r.type] || 0) * 100 - i }; })
        .sort(function (a, b) { return b.k - a.k; })
        .map(function (x) { return x.r; });
    });
  }

  // A box around the place: its own extent, at least 3 km and at most 8 km each way.
  function box(r) {
    var b = r.boundingbox.map(Number); // [south, north, west, east]
    var lat = (b[0] + b[1]) / 2, lon = (b[2] + b[3]) / 2;
    var kx = 111.32 * Math.cos(lat * Math.PI / 180), ky = 110.54;
    var half = Math.min(8, Math.max(3, Math.hypot((b[1] - b[0]) * ky, (b[3] - b[2]) * kx) / 2));
    return [lat - half / ky, lon - half / kx, lat + half / ky, lon + half / kx];
  }

  function overpass(bb) {
    var s = bb.map(function (v) { return v.toFixed(5); }).join(',');
    var q = '[out:json][timeout:40];(way["aerialway"~"^(' + LIFT_TYPES + ')$"](' + s + ');' +
      'way["piste:type"="downhill"](' + s + '););out geom;';
    var body = 'data=' + encodeURIComponent(q);
    var hdr = { 'Content-Type': 'application/x-www-form-urlencoded' };
    // Each public server in turn; the public servers often answer 429 / 504 under load,
    // so after a short pause go round once more.
    var tries = OVERPASS.concat(OVERPASS);
    return tries.reduce(function (p, url, i) {
      return p.catch(function (e) {
        if (i > 0 && window.console) console.warn('overpass', e.message);
        var wait = i === OVERPASS.length ? new Promise(function (ok) { setTimeout(ok, 3000); }) : Promise.resolve();
        return wait.then(function () { return fetchJson(url, { method: 'POST', body: body, headers: hdr }, 45000); });
      });
    }, Promise.reject(new Error('start')));
  }

  function pick(r) {
    var my = ++seq;
    var name = r.name || r.display_name.split(',')[0];
    alts.querySelectorAll('button').forEach(function (b) { b.disabled = true; });
    say('Reading the lifts and runs of ' + name + ' from OpenStreetMap. This can take up to 30 seconds.');
    board.classList.add('try-busy');
    overpass(box(r)).then(function (d) {
      if (my !== seq) return;
      var lifts = [], runs = [];
      d.elements.forEach(function (e) {
        if (!e.geometry || e.geometry.length < 2) return;
        var t = e.tags || {};
        if (t.disused === 'yes' || t.abandoned === 'yes') return;
        (t.aerialway ? lifts : runs).push({ t: t, g: e.geometry });
      });
      board.classList.remove('try-busy');
      alts.querySelectorAll('button').forEach(function (b) { b.disabled = false; });
      if (!lifts.length) {
        say('OpenStreetMap has no ski lifts mapped around ' + name + '. Try the resort\'s full name, pick another match, or request it anyway.', true);
        show(name, r, [], []);
        return;
      }
      say('');
      show(name, r, lifts, runs);
      // On a phone the board sits below the form: bring it into view.
      if (window.matchMedia('(max-width:820px)').matches) board.scrollIntoView({ behavior: 'smooth', block: 'center' });
      track('try_mountain', { map_name: name, lift_count: lifts.length });
    }).catch(function (e) {
      if (my !== seq) return;
      board.classList.remove('try-busy');
      alts.querySelectorAll('button').forEach(function (b) { b.disabled = false; });
      say('OpenStreetMap is busy right now (' + e.message + '). Try again in a minute, or request the mountain below.', true);
      show(name, r, [], []);
    });
  }

  // ---------------------------------------------------------------- drawing

  function show(name, r, lifts, runs) {
    var lat0 = Number(r.lat), lon0 = Number(r.lon);
    var kx = 111320 * Math.cos(lat0 * Math.PI / 180), ky = 110540;
    var proj = function (p) { return [(p.lon - lon0) * kx, (p.lat - lat0) * ky]; };
    lifts.forEach(function (l, i) {
      l.p = l.g.map(proj);
      l.name = l.t.name || l.t.ref || prettyType(l.t.aerialway);
      l.s = sample(i);
    });
    // Our signs hang uphill up: turn the map so the lifts (mapped bottom to top) point up on average.
    var ux = 0, uy = 0;
    lifts.forEach(function (l) {
      var a = l.p[0], b = l.p[l.p.length - 1], n = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      ux += (b[0] - a[0]) / n; uy += (b[1] - a[1]) / n;
    });
    var up = lifts.length && Math.hypot(ux, uy) > 0.3 ? Math.atan2(ux, uy) : 0;
    state = { name: name, r: r, lifts: lifts, runs: runs.map(function (x) { return x.g.map(proj); }), turn: up };
    lifts.sort(function (a, b) { return a.name.localeCompare(b.name); });
    draw();
    var url = new URL(location.href);
    url.searchParams.set('q', input.value.trim() || name);
    history.replaceState(null, '', url);
    listLifts();
    request();
    stats.innerHTML = lifts.length
      ? '<b>' + lifts.length + '</b> lifts &middot; <b>' + runs.length + '</b> runs mapped in OpenStreetMap'
      : '';
    var mine = OURS[norm(name).replace(/ (ski|mountain|resort|ski resort|ski area|mountain resort)$/g, '')];
    ours.innerHTML = mine ? 'We already make ' + esc(mine[0]) + ': <a href="' + mine[1] + '">see its live map</a>.' : '';
    ours.hidden = !mine;
    cta.hidden = false;
  }

  function prettyType(t) { return (t || 'lift').replace(/_/g, ' ').replace(/^./, function (c) { return c.toUpperCase(); }); }

  // Sample lights, not live status: mostly open, a few on hold or closed.
  function sample(i) {
    var h = Math.sin((i + 1) * 12.9898 + seq * 78.233) * 43758.5453;
    var x = h - Math.floor(h);
    return x < 0.7 ? 'open' : x < 0.85 ? 'hold' : 'closed';
  }

  function el(tag, attrs) {
    var e = document.createElementNS(NS, tag);
    for (var k in attrs) e.setAttribute(k, attrs[k]);
    return e;
  }

  function draw() {
    var s = state, c = Math.cos(s.turn), sn = Math.sin(s.turn);
    var rot = function (p) { return [p[0] * c - p[1] * sn, -(p[0] * sn + p[1] * c)]; }; // turned, then y down for SVG
    var xs = [], ys = [];
    var lifts = s.lifts.map(function (l) { var q = l.p.map(rot); q.forEach(function (p) { xs.push(p[0]); ys.push(p[1]); }); return q; });
    var runs = s.runs.map(function (r) { return r.map(rot); });
    board.innerHTML = '';
    if (!xs.length) { board.innerHTML = '<p class="try-empty">' + esc(s.name) + '<br><span>No lifts to draw</span></p>'; return; }
    var x0 = Math.min.apply(null, xs), x1 = Math.max.apply(null, xs);
    var y0 = Math.min.apply(null, ys), y1 = Math.max.apply(null, ys);
    var w = Math.max(x1 - x0, 400), h = Math.max(y1 - y0, 400);
    // Keep the board between portrait and wide landscape, like the boards we make.
    if (w / h > 1.6) h = w / 1.6;
    if (h / w > 1.25) w = h / 1.25;
    var cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, pad = 0.16;
    w *= 1 + 2 * pad; h *= 1 + 2 * pad;
    var svg = el('svg', {
      viewBox: [cx - w / 2, cy - h / 2, w, h].map(Math.round).join(' '),
      role: 'img', 'aria-label': 'Sample lift map of ' + s.name + ' with ' + s.lifts.length + ' lifts'
    });
    var line = function (q) { return 'M' + q.map(function (p) { return Math.round(p[0]) + ' ' + Math.round(p[1]); }).join('L'); };
    var sw = w / 420;
    var g = el('g', { 'class': 'try-runs', 'stroke-width': (sw * 0.9).toFixed(1) });
    runs.forEach(function (q) { g.appendChild(el('path', { d: line(q) })); });
    svg.appendChild(g);
    g = el('g', { 'class': 'try-liftlines', 'stroke-width': (sw * 1.5).toFixed(1) });
    lifts.forEach(function (q) { g.appendChild(el('path', { d: line(q) })); });
    svg.appendChild(g);
    g = el('g', { 'class': 'try-leds' });
    lifts.forEach(function (q, i) {
      var top = q[q.length - 1], l = s.lifts[i];
      var led = el('circle', { cx: Math.round(top[0]), cy: Math.round(top[1]), r: (sw * 4.2).toFixed(1), 'class': 'tled s-' + l.s, style: '--i:' + i });
      var t = el('title', {}); t.textContent = l.name + ': ' + WORD[l.s] + ' (sample)';
      led.appendChild(t);
      g.appendChild(led);
    });
    svg.appendChild(g);
    board.appendChild(svg);
    var cap = document.createElement('p');
    cap.className = 'try-name';
    cap.textContent = s.name;
    board.appendChild(cap);
    var pill = document.createElement('span');
    pill.className = 'sample';
    pill.textContent = 'Sample lights';
    board.appendChild(pill);
  }

  function listLifts() {
    var ls = state.lifts;
    liftsSec.hidden = !ls.length;
    liftHead.textContent = 'The ' + ls.length + ' lifts of ' + state.name + ', as OpenStreetMap has them.';
    liftList.innerHTML = ls.map(function (l) {
      return '<li><i class="led s-' + l.s + '"></i>' + esc(l.name) + '</li>';
    }).join('');
  }

  function request() {
    var s = state, r = s.r;
    var osm = 'https://www.openstreetmap.org/#map=14/' + Number(r.lat).toFixed(4) + '/' + Number(r.lon).toFixed(4);
    var names = s.lifts.map(function (l) { return l.name; });
    var body = 'Hi, I would like a live lift map of ' + s.name + '.\n\n' +
      'Where: ' + r.display_name + '\n' + osm + '\n' +
      (names.length ? 'OpenStreetMap shows ' + names.length + ' lifts: ' + names.slice(0, 40).join(', ') + (names.length > 40 ? ', ...' : '') + '\n' : '') +
      '\nMy name:\nShip to (city, country):\n';
    req.href = 'mailto:' + INBOX + '?subject=' + encodeURIComponent('Request this mountain: ' + s.name) + '&body=' + encodeURIComponent(body);
    // The page's GA click handler reads the global M as map_name: make it this mountain.
    window.M = s.name;
  }

  // ---------------------------------------------------------------- wiring

  function run(q) {
    q = q.trim();
    if (!q) return;
    input.value = q;
    alts.innerHTML = '';
    cta.hidden = true;
    say('Looking up ' + q + ' on OpenStreetMap...');
    var my = ++seq;
    search(q).then(function (rs) {
      if (my !== seq) return;
      if (!rs.length) { say('OpenStreetMap does not know "' + q + '". Try the resort\'s full name, or add the state or country.', true); return; }
      alts.innerHTML = rs.length > 1
        ? '<li class="try-alt-head">Not the one?</li>' + rs.slice(0, 5).map(function (r, i) {
          return '<li><button type="button" data-i="' + i + '"' + (i === 0 ? ' aria-pressed="true"' : '') + '>' + esc(r.display_name.split(',').slice(0, 3).join(',')) + '</button></li>';
        }).join('')
        : '';
      alts.onclick = function (e) {
        var b = e.target.closest('button[data-i]');
        if (!b) return;
        alts.querySelectorAll('button').forEach(function (x) { x.removeAttribute('aria-pressed'); });
        b.setAttribute('aria-pressed', 'true');
        pick(rs[Number(b.getAttribute('data-i'))]);
      };
      pick(rs[0]);
    }).catch(function (e) {
      if (my !== seq) return;
      say('The OpenStreetMap search did not answer (' + e.message + '). Try again in a minute.', true);
    });
  }

  form.addEventListener('submit', function (e) { e.preventDefault(); run(input.value); });
  document.querySelectorAll('[data-try]').forEach(function (b) {
    b.addEventListener('click', function () { run(b.getAttribute('data-try')); input.focus({ preventScroll: true }); });
  });
  $('try-turn').addEventListener('click', function () { if (state) { state.turn += Math.PI / 4; draw(); } });
  $('try-shuffle').addEventListener('click', function () {
    if (!state) return;
    seq++;
    state.lifts.forEach(function (l, i) { l.s = sample(i); });
    draw(); listLifts();
  });
  req.addEventListener('click', function () { if (state) track('request_mountain', { map_name: state.name, lift_count: state.lifts.length }); });
  var q0 = new URLSearchParams(location.search).get('q');
  if (q0) run(q0);
})();
