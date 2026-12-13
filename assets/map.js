/* livewallsign.com /map/: every mountain we make, on a globe you can turn.
 * Drag (or swipe) to turn it, scroll or pinch to zoom, and pick a mountain (its square
 * on the globe or its tile in the rail) to fly there: the globe pulls out, turns and
 * closes in on it, its contours, runs and lifts fade in, and its card shows the board
 * lit live (live.js lights [data-live]) with links to its lift map and status.
 * Mountains come from the rail's tiles (built by build_site.py: only those we make or
 * read live), their maps from assets/geo/<slug>.json (tools/geo_data.py). Inside the
 * title-bar overlay (?embed, assets/mapnav.js) a Close button and Escape ask the page
 * to close it. #<slug> opens on that mountain. No dependencies. */
(function () {
  var box = document.querySelector('[data-explore]');
  if (!box || !window.requestAnimationFrame || !document.createElement('canvas').getContext) return;
  var root = document.documentElement.getAttribute('data-root') || '/';
  var embed = /[?&]embed\b/.test(location.search);
  var still = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var RAD = Math.PI / 180, FLY = 3600;

  var canvas = document.createElement('canvas');
  canvas.className = 'ex-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  box.insertBefore(canvas, box.firstChild);
  var ctx = canvas.getContext('2d');
  var W = 0, H = 0, DPR = 1;
  var rail = box.querySelector('.ex-rail'), head = box.querySelector('.ex-head');

  // ---- the mountains: one per rail tile
  var ms = [], bySlug = {};
  var tiles = box.querySelectorAll('.ex-tile');
  for (var i = 0; i < tiles.length; i++) {
    var t = tiles[i];
    var m = {
      slug: t.getAttribute('data-slug'), name: t.getAttribute('data-name'),
      lon: +t.getAttribute('data-lon'), lat: +t.getAttribute('data-lat'),
      geoUrl: t.getAttribute('data-geo'), live: t.hasAttribute('data-live'),
      tile: t, card: box.querySelector('[data-card="' + t.getAttribute('data-slug') + '"]'), geo: null
    };
    ms.push(m); bySlug[m.slug] = m;
  }

  var view = { lon: -108, lat: 42, z: 0 };
  var sel = null, shown = null, shownA = 0, anim = null, hover = null;
  var world = null;

  function decode(lines, unit, ox, oy) {
    var out = [];
    for (var i = 0; i < lines.length; i++) {
      var l = lines[i], x = 0, y = 0, pts = new Float64Array(l.length);
      for (var j = 0; j < l.length; j += 2) {
        x += l[j]; y += l[j + 1];
        pts[j] = (ox + x * unit) * RAD; pts[j + 1] = (oy + y * unit) * RAD;
      }
      out.push(pts);
    }
    return out;
  }
  function load(url) {
    return fetch(url).then(function (r) { if (!r.ok) throw new Error(url + ' ' + r.status); return r.json(); });
  }
  function geoOf(m) {
    if (!m.geoUrl) return Promise.resolve(null);
    if (m.geo) return m.geo;
    m.geo = load(root + m.geoUrl).then(function (g) {
      var c = g.center, o = {
        contours: decode(g.contours, g.unit, c[0], c[1]),
        runs: decode(g.runs, g.unit, c[0], c[1]),
        lifts: decode(g.lifts, g.unit, c[0], c[1]),
        lon: c[0], lat: c[1], bbox: null
      };
      // frame the skiing (lifts + runs); the contours fill in around it
      var x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9, ls = o.lifts.concat(o.runs);
      for (var i = 0; i < ls.length; i++) for (var j = 0; j < ls[i].length; j += 2) {
        var x = ls[i][j] / RAD, y = ls[i][j + 1] / RAD;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
      if (ls.length) { o.bbox = [x0, y0, x1, y1]; o.lon = (x0 + x1) / 2; o.lat = (y0 + y1) / 2; }
      return o;
    });
    return m.geo;
  }

  // ---- layout: the clear part of the screen the globe centres in (beside the rail and card)
  var F = { x: 0, y: 0, w: 0, h: 0 };
  function layout() {
    var b = box.getBoundingClientRect();
    var l = 0, r = W, top = 0, bot = H;
    var card = sel && sel.card && !sel.card.hidden ? sel.card.getBoundingClientRect() : null;
    if (W >= 820) {
      if (rail) l = rail.getBoundingClientRect().right - b.left;
      if (card) r = card.left - b.left;
      if (head) top = Math.min(H * 0.25, head.getBoundingClientRect().bottom - b.top);
    } else {
      if (head) top = head.getBoundingClientRect().bottom - b.top;
      var lowest = rail ? rail.getBoundingClientRect().top - b.top : H;
      if (card) lowest = Math.min(lowest, card.top - b.top);
      bot = lowest;
    }
    F = { x: (l + r) / 2, y: (top + bot) / 2, w: Math.max(r - l, 160), h: Math.max(bot - top, 160) };
  }
  function zGlobe() { return Math.log(Math.min(F.w, F.h) * 0.44); }
  function zStart() { return Math.log(Math.min(F.w, F.h) * 1.15); }
  function zMax() { return Math.log(Math.min(F.w, F.h) / 0.0012); }
  function zMountain(g) {
    if (!g || !g.bbox) return Math.log(Math.min(F.w, F.h) / 0.09);  // no map yet: its region with a marker
    var b = g.bbox, span = Math.max((b[2] - b[0]) * Math.cos(g.lat * RAD), b[3] - b[1]) * RAD;
    return Math.log(Math.min(F.w, F.h) * 0.74 / Math.max(span, 1e-4));
  }

  function resize() {
    var r = box.getBoundingClientRect();
    DPR = Math.min(window.devicePixelRatio || 1, 2);
    W = r.width; H = r.height;
    canvas.width = Math.round(W * DPR); canvas.height = Math.round(H * DPR);
    var old = F.w ? Math.min(F.w, F.h) : 0;
    layout();
    if (!view.z) view.z = zStart();
    else if (old) view.z += Math.log(Math.min(F.w, F.h) / old);
    draw();
  }

  // ---- orthographic projection about the view centre
  var P = { l0: 0, s0: 0, c0: 1, R: 1 };
  function setProj() {
    P.l0 = view.lon * RAD; P.s0 = Math.sin(view.lat * RAD); P.c0 = Math.cos(view.lat * RAD); P.R = Math.exp(view.z);
  }
  function project(lon, lat) {
    var lam = lon * RAD - P.l0, phi = lat * RAD, cp = Math.cos(phi), sp = Math.sin(phi), cl = Math.cos(lam);
    if (P.s0 * sp + P.c0 * cp * cl < 0) return null;
    return { x: F.x + P.R * cp * Math.sin(lam), y: F.y - P.R * (P.c0 * sp - P.s0 * cp * cl) };
  }
  function path(lines, step) {
    ctx.beginPath();
    var R = P.R, fx = F.x, fy = F.y, s0 = P.s0, c0 = P.c0, l0 = P.l0;
    for (var i = 0; i < lines.length; i++) {
      var pts = lines[i], pen = false;
      for (var j = 0; j < pts.length; j += step) {
        var lam = pts[j] - l0, phi = pts[j + 1], cp = Math.cos(phi), sp = Math.sin(phi), cl = Math.cos(lam);
        if (s0 * sp + c0 * cp * cl < 0) { pen = false; continue; }
        var x = fx + R * cp * Math.sin(lam), y = fy - R * (c0 * sp - s0 * cp * cl);
        if (pen) ctx.lineTo(x, y); else { ctx.moveTo(x, y); pen = true; }
      }
    }
  }
  var grat = null;
  function graticule() {
    if (grat) return grat;
    grat = [];
    var k, j, l;
    for (k = -180; k < 180; k += 15) { l = []; for (j = -80; j <= 80; j += 2) l.push(k * RAD, j * RAD); grat.push(l); }
    for (j = -75; j <= 75; j += 15) { l = []; for (k = -180; k <= 180; k += 2) l.push(k * RAD, j * RAD); grat.push(l); }
    return grat;
  }
  function ink(a) { return 'rgba(214,226,240,' + a.toFixed(3) + ')'; }
  function green(a) { return 'rgba(56,255,106,' + a.toFixed(3) + ')'; }

  function draw() {
    if (!W) return;
    setProj();
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    var R = P.R, zg = zGlobe();
    var close = Math.max(0, Math.min(1, (view.z - zg - 3.4) / 2.6));
    var wa = 1 - close * 0.85;
    if (R < Math.max(W, H) * 1.5) {
      ctx.beginPath(); ctx.arc(F.x, F.y, R, 0, Math.PI * 2);
      ctx.fillStyle = ink(0.03); ctx.fill();
      ctx.lineWidth = 1; ctx.strokeStyle = ink(0.24); ctx.stroke();
    }
    ctx.lineWidth = 1;
    path(graticule(), 2); ctx.strokeStyle = ink(0.07 * wa); ctx.stroke();
    if (world) {
      path(world.states, 2); ctx.strokeStyle = ink(0.2 * wa); ctx.stroke();
      path(world.borders, 2); ctx.strokeStyle = ink(0.3 * wa); ctx.stroke();
      path(world.coast, 2); ctx.strokeStyle = ink(0.5 * wa); ctx.stroke();
    }
    if (shown && shown.map && shownA > 0.01) {
      var o = shown.map, ma = shownA * Math.max(0, Math.min(1, (view.z - zMountain(o) + 2.6) / 2.0));
      if (ma > 0.01) {
        ctx.lineWidth = 1;
        path(o.contours, 2); ctx.strokeStyle = ink(0.22 * ma); ctx.stroke();
        path(o.runs, 2); ctx.strokeStyle = ink(0.34 * ma); ctx.stroke();
        ctx.lineWidth = 1.6;
        path(o.lifts, 2); ctx.strokeStyle = ink(0.8 * ma); ctx.stroke();
      }
    }
    // every mountain's square; names once they spread apart (and always for the picked one)
    var named = view.z > zg + 1.0;
    ctx.font = '600 10.5px ui-monospace,SFMono-Regular,Menlo,monospace';
    ctx.textAlign = 'left';
    for (var i = 0; i < ms.length; i++) {
      var m = ms[i], q = project(m.lon, m.lat);
      m.at = q;
      if (!q) continue;
      var on = m === sel, hv = m === hover, s = on || hv ? 5 : 3.5;
      var fade = on && shown === m && shown.map ? 1 - Math.max(0, Math.min(1, (view.z - zMountain(shown.map) + 1.2) / 1.2)) : 1;
      if (fade < 0.02) continue;
      ctx.fillStyle = m.live ? green(0.95 * fade) : ink(0.9 * fade);
      ctx.fillRect(q.x - s, q.y - s, 2 * s, 2 * s);
      if (on || hv) {
        ctx.strokeStyle = m.live ? green(0.5 * fade) : ink(0.5 * fade);
        ctx.lineWidth = 1;
        ctx.strokeRect(q.x - s - 5.5, q.y - s - 5.5, 2 * s + 11, 2 * s + 11);
      }
      if (named || on || hv) {
        ctx.fillStyle = ink((on || hv ? 0.95 : 0.62) * fade);
        ctx.fillText(m.name.toUpperCase(), q.x + s + 8, q.y + 3.5);
      }
    }
  }

  // ---- flights (the hero globe's three acts: pull out, turn, close in)
  function ease(t) { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }
  function clamp01(t) { return t < 0 ? 0 : t > 1 ? 1 : t; }
  function slerp(a, b) {
    var l1 = a.lon * RAD, p1 = a.lat * RAD, l2 = b.lon * RAD, p2 = b.lat * RAD;
    var x1 = Math.cos(p1) * Math.cos(l1), y1 = Math.cos(p1) * Math.sin(l1), z1 = Math.sin(p1);
    var x2 = Math.cos(p2) * Math.cos(l2), y2 = Math.cos(p2) * Math.sin(l2), z2 = Math.sin(p2);
    var d = Math.acos(Math.max(-1, Math.min(1, x1 * x2 + y1 * y2 + z1 * z2)));
    return {
      d: d,
      at: function (t) {
        if (d < 1e-9) return { lon: b.lon, lat: b.lat };
        var s = Math.sin(d), A = Math.sin((1 - t) * d) / s, B = Math.sin(t * d) / s;
        var x = A * x1 + B * x2, y = A * y1 + B * y2, z = A * z1 + B * z2;
        return { lon: Math.atan2(y, x) / RAD, lat: Math.atan2(z, Math.sqrt(x * x + y * y)) / RAD };
      }
    };
  }
  function stop() { if (anim) cancelAnimationFrame(anim); anim = null; }

  function flyTo(m, o) {
    stop();
    var to = o && o.bbox ? { lon: o.lon, lat: o.lat } : { lon: m.lon, lat: m.lat };
    var from = { lon: view.lon, lat: view.lat, z: view.z }, prev = shown, prevA = shownA;
    var z1 = zMountain(o), zg = zGlobe(), arc = slerp(from, to);
    m.map = o;
    if (still) {
      view.lon = to.lon; view.lat = to.lat; view.z = z1; shown = m; shownA = 1; draw();
      return;
    }
    var zMid = Math.max(zg, Math.min(Math.min(from.z, z1) - 1.6, Math.log(Math.min(F.w, F.h) / (6 * Math.max(arc.d, 1e-4)))));
    var t0 = performance.now(), swap = false, dur = arc.d < 0.002 && Math.abs(from.z - z1) < 0.5 ? 900 : FLY;
    function step(now) {
      var t = clamp01((now - t0) / dur);
      if (t < 0.42) view.z = from.z + (zMid - from.z) * ease(t / 0.42);
      else if (t > 0.58) view.z = zMid + (z1 - zMid) * ease((t - 0.58) / 0.42);
      else view.z = zMid;
      var c = arc.at(ease(clamp01((t - 0.25) / 0.5)));
      view.lon = c.lon; view.lat = c.lat;
      if (t < 0.4) { shown = prev; shownA = prevA * (1 - t / 0.4); }
      else { if (!swap) { shown = m; swap = true; } shownA = clamp01((t - 0.55) / 0.45); }
      draw();
      anim = t < 1 ? requestAnimationFrame(step) : null;
      canvas.setAttribute('data-at', anim ? 'flying' : m.slug);
    }
    anim = requestAnimationFrame(step);
  }

  function select(m, why) {
    if (!m) return;
    sel = m;
    for (var i = 0; i < ms.length; i++) {
      ms[i].tile.setAttribute('aria-pressed', ms[i] === m ? 'true' : 'false');
      if (ms[i].card) ms[i].card.hidden = ms[i] !== m;
    }
    box.classList.add('ex-picked');
    if (why !== 'tile' && m.tile.scrollIntoView) m.tile.scrollIntoView({ block: 'nearest', inline: 'center', behavior: still ? 'auto' : 'smooth' });
    if (history.replaceState) history.replaceState(null, '', location.pathname + location.search + '#' + m.slug);
    layout();
    draw();
    geoOf(m).then(function (o) { if (sel === m) flyTo(m, o); })
      .catch(function (e) { console.warn('map: no map of ' + m.slug, e); if (sel === m) flyTo(m, null); });
  }

  function unselect() {
    sel = null;
    for (var i = 0; i < ms.length; i++) { ms[i].tile.setAttribute('aria-pressed', 'false'); if (ms[i].card) ms[i].card.hidden = true; }
    box.classList.remove('ex-picked');
    if (history.replaceState) history.replaceState(null, '', location.pathname + location.search);
    layout(); draw();
  }

  // ---- turning, zooming, picking
  var ptrs = {}, drag = null, vel = { lon: 0, lat: 0 }, coast = null;
  function nPtrs() { var n = 0; for (var k in ptrs) n++; return n; }
  function pinchDist() {
    var p = [], k; for (k in ptrs) p.push(ptrs[k]);
    return p.length < 2 ? 0 : Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y);
  }
  function hit(x, y) {
    var best = null, bd = 18;
    for (var i = 0; i < ms.length; i++) {
      var q = ms[i].at; if (!q) continue;
      var d = Math.hypot(q.x - x, q.y - y);
      if (d < bd) { bd = d; best = ms[i]; }
    }
    return best;
  }
  function local(e) { var b = canvas.getBoundingClientRect(); return { x: e.clientX - b.left, y: e.clientY - b.top }; }
  function clampView() {
    view.lat = Math.max(-80, Math.min(80, view.lat));
    view.lon = ((view.lon + 540) % 360) - 180;
    view.z = Math.max(zGlobe() - 0.4, Math.min(zMax(), view.z));
  }

  canvas.addEventListener('pointerdown', function (e) {
    stop(); if (coast) { cancelAnimationFrame(coast); coast = null; }
    var p = local(e);
    ptrs[e.pointerId] = p;
    // capture keeps a drag going off the canvas; a pointer the browser already let go of cannot be captured
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { console.warn('map: drag without pointer capture', err.name); }
    drag = { x: p.x, y: p.y, x0: p.x, y0: p.y, t: performance.now(), moved: 0, pinch: pinchDist(), z: view.z };
    vel = { lon: 0, lat: 0 };
  });
  canvas.addEventListener('pointermove', function (e) {
    var p = local(e);
    if (!drag) {
      var h = hit(p.x, p.y);
      if (h !== hover) { hover = h; canvas.style.cursor = h ? 'pointer' : 'grab'; draw(); }
      return;
    }
    ptrs[e.pointerId] = p;
    if (nPtrs() >= 2) {
      var d = pinchDist();
      if (drag.pinch > 0 && d > 0) { view.z = drag.z + Math.log(d / drag.pinch); clampView(); draw(); }
      drag.moved = 99;
      return;
    }
    var dx = p.x - drag.x, dy = p.y - drag.y, now = performance.now(), dt = Math.max(now - drag.t, 1);
    drag.moved = Math.max(drag.moved, Math.hypot(p.x - drag.x0, p.y - drag.y0));
    var k = 1 / P.R / RAD;
    var dl = -dx * k / Math.max(Math.cos(view.lat * RAD), 0.2), dp = dy * k;
    view.lon += dl; view.lat += dp;
    vel = { lon: dl / dt * 16, lat: dp / dt * 16 };
    drag.x = p.x; drag.y = p.y; drag.t = now;
    canvas.style.cursor = 'grabbing';
    clampView(); draw();
  });
  function up(e) {
    var p = local(e);
    delete ptrs[e.pointerId];
    if (!drag) return;
    if (nPtrs() > 0) { var q; for (var k in ptrs) q = ptrs[k]; drag = { x: q.x, y: q.y, x0: q.x, y0: q.y, t: performance.now(), moved: 99, pinch: 0, z: view.z }; return; }
    var tap = drag.moved < 6;
    drag = null;
    canvas.style.cursor = 'grab';
    if (tap) {
      var h = hit(p.x, p.y);
      if (h) select(h, 'globe');
      return;
    }
    // let it coast to a stop
    (function glide() {
      vel.lon *= 0.92; vel.lat *= 0.92;
      if (Math.abs(vel.lon) + Math.abs(vel.lat) < 1e-4 / Math.exp(view.z - zGlobe())) { coast = null; return; }
      view.lon += vel.lon; view.lat += vel.lat; clampView(); draw();
      coast = requestAnimationFrame(glide);
    })();
  }
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('pointerleave', function () { if (!drag && hover) { hover = null; draw(); } });
  canvas.addEventListener('wheel', function (e) {
    e.preventDefault(); stop();
    view.z -= (e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY) * 0.0022;
    clampView(); draw();
  }, { passive: false });
  canvas.addEventListener('dblclick', function (e) {
    stop(); var p = local(e), h = hit(p.x, p.y);
    if (h) { select(h, 'globe'); return; }
    view.z += 0.9; clampView(); draw();
  });

  for (var j = 0; j < ms.length; j++) (function (m) {
    m.tile.addEventListener('click', function () { select(m, 'tile'); });
    m.tile.addEventListener('mouseenter', function () { hover = m; draw(); });
    m.tile.addEventListener('mouseleave', function () { if (hover === m) { hover = null; draw(); } });
  })(ms[j]);

  var zo = box.querySelectorAll('[data-ex-zoom]');
  for (var k = 0; k < zo.length; k++) zo[k].addEventListener('click', function () {
    stop(); var d = +this.getAttribute('data-ex-zoom');
    if (d < 0 && sel && view.z < zGlobe() + 1.2) unselect();
    view.z += d; clampView(); draw();
  });
  var all = box.querySelector('[data-ex-all]');
  if (all) all.addEventListener('click', function () {
    unselect(); stop();
    var from = { lon: view.lon, lat: view.lat, z: view.z }, z1 = zStart(), arc = slerp(from, { lon: -108, lat: 42 }), t0 = performance.now();
    (function step(now) {
      var t = clamp01((now - t0) / 1600), e = ease(t), c = arc.at(e);
      view.lon = c.lon; view.lat = c.lat; view.z = from.z + (z1 - from.z) * e; draw();
      anim = t < 1 ? requestAnimationFrame(step) : null;
    })(t0);
  });

  // ---- inside the title-bar overlay: Close (and Escape) hand back to the page
  function closeOverlay() { if (window.parent !== window) window.parent.postMessage({ lws: 'map:close' }, location.origin); }
  if (embed) {
    var cl = box.querySelectorAll('[data-ex-close]');
    for (var c = 0; c < cl.length; c++) { cl[c].hidden = false; cl[c].addEventListener('click', closeOverlay); }
    var links = document.querySelectorAll('a[href]');
    for (var a = 0; a < links.length; a++) links[a].setAttribute('target', '_top');
  }
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    if (sel) unselect(); else if (embed) closeOverlay();
  });

  window.addEventListener('resize', resize);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(resize);
  resize();
  canvas.style.cursor = 'grab';
  load(root + 'assets/geo/world.json').then(function (w) {
    world = { coast: decode(w.coast, w.unit, 0, 0), borders: decode(w.borders, w.unit, 0, 0), states: decode(w.states, w.unit, 0, 0) };
    draw();
  }).catch(function (e) { console.warn('map: no world outline', e); }).then(function () {
    var want = bySlug[decodeURIComponent(location.hash.slice(1))];
    if (want) select(want, 'hash');
  });
})();
