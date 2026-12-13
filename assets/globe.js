/* livewallsign.com hero globe.
 * A faint orthographic globe behind a hero .stage[data-globe]. Each slide names its
 * mountain's map file in data-geo (assets/geo/<slug>.json, site/tools/geo_data.py);
 * when live.js moves the stage it fires "stage:change" and the globe zooms out,
 * turns, and settles on the next mountain, whose contours, runs and lifts fade in.
 * On a wide window (FULL px and up) the mountain's whole topo box fills the hero edge
 * to edge, behind the copy and the board; between that and a phone it sits in the
 * clear space under the copy; on a phone it frames the board. Draws only while it
 * moves. No dependencies. */
(function () {
  var stage = document.querySelector('.stage[data-globe]');
  var hero = stage && stage.closest('.hero');
  if (!hero || !window.requestAnimationFrame || !document.createElement('canvas').getContext) return;
  var root = document.documentElement.getAttribute('data-root') || '/';
  var still = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var RAD = Math.PI / 180, FLY = 4200, FULL = 1100;

  var canvas = document.createElement('canvas');
  canvas.className = 'globe';
  canvas.setAttribute('aria-hidden', 'true');
  hero.insertBefore(canvas, hero.firstChild);
  var ctx = canvas.getContext('2d');
  var W = 0, H = 0, DPR = 1;

  var world = null, geos = {}, slides = stage.querySelectorAll('.slide');
  // view: centre lon/lat (deg), log of the globe radius in px, and which mountain is shown how strongly
  var view = { lon: -100, lat: 38, z: 0, geo: null, a: 0, mark: null, mk: 0 };
  var anim = null;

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

  function geoOf(k) {
    var url = slides[k] && slides[k].getAttribute('data-geo');
    if (!url) return Promise.resolve(null);
    if (geos[url]) return geos[url];
    geos[url] = load(root + url).then(function (g) {
      var c = g.center, t = g.bbox || [c[0], c[1], c[0], c[1]];
      var m = {
        name: g.name, lon: c[0], lat: c[1], bbox: g.bbox,
        // the whole topo box: a wide window fills the hero with it
        topo: { lon: (t[0] + t[2]) / 2, lat: (t[1] + t[3]) / 2, bbox: t },
        contours: decode(g.contours, g.unit, c[0], c[1]),
        runs: decode(g.runs, g.unit, c[0], c[1]),
        lifts: decode(g.lifts, g.unit, c[0], c[1]),
        empty: !g.lifts.length && !g.runs.length && !g.contours.length
      };
      // frame the skiing (lifts + runs), not the wider topo box: the contours fill in around it
      var x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9, ls = m.lifts.concat(m.runs);
      for (var i = 0; i < ls.length; i++) for (var j = 0; j < ls[i].length; j += 2) {
        var x = ls[i][j] / RAD, y = ls[i][j + 1] / RAD;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
      if (ls.length) { m.bbox = [x0, y0, x1, y1]; m.lon = (x0 + x1) / 2; m.lat = (y0 + y1) / 2; }
      return m;
    });
    return geos[url];
  }

  // ---- layout: where the mountain sits, and how big the globe is at each end of a flight
  // L: the mountain's centre and the square it fills. On a desktop it sits in the clear
  // space under the copy (the CSS lifts the copy to the top of the hero). On a phone it
  // sits behind the board.
  var L = { x: 0, y: 0, size: 0, full: false, copy: null };
  function layout() {
    var copy = hero.querySelector('.hero-copy');
    var h = hero.getBoundingClientRect();
    var wide = W >= FULL && !!copy;
    canvas.classList.toggle('globe-full', wide);
    if (wide) {
      // a wide window: the topo fills the whole hero, centred on it; the copy column is
      // remembered so the lines can step back behind the words
      var cr = copy.getBoundingClientRect();
      L = { x: W / 2, y: H / 2, size: Math.max(W, H), full: true,
        copy: { l: cr.left - h.left, r: cr.right - h.left, b: cr.bottom - h.top } };
      return;
    }
    if (W < 820 || !copy) {
      // a phone: centred on the board and wider than it, so the mountain frames it
      var b = stage.getBoundingClientRect();
      L = { x: W * 0.5, y: b.height ? b.top - h.top + b.height * 0.42 : H * 0.3, size: W * 1.05, full: false, copy: null };
      return;
    }
    var c = copy.getBoundingClientRect();
    // the space under the copy that is on screen at the top of the page (the hero can run past the fold)
    var bottom = Math.min(H, window.innerHeight - Math.max(h.top + window.scrollY, 0));
    var top = c.bottom - h.top + 20, free = bottom - top - 44;
    // never smaller than 220 px: on a page with long copy it runs on below the fold rather than under the words
    var size = Math.min(Math.max(free, 220), c.width * 0.95);
    L = { x: c.left - h.left + c.width * 0.42, y: top + size / 2, size: size, full: false, copy: null };
  }
  // where the view centres on a mountain: its whole topo box when it fills the window, else its skiing
  function aim(g) { return L.full && !g.empty ? g.topo : g; }
  function focus() { return L; }
  function zGlobe() { return Math.log(Math.min(W, H) * (W < 820 ? 0.55 : 0.46)); }
  function zMountain(g) {
    // no map of it yet (open to order, not drawn): hold on its region (~1400 km) with its marker
    if (g.empty) return Math.log(Math.min(W, H) / 0.22);
    if (L.full) {
      // cover the hero with the topo box, a touch over so its square edge stays off screen
      var t = g.topo.bbox, cx = Math.cos(g.topo.lat * RAD);
      var sx = Math.max((t[2] - t[0]) * cx * RAD, 1e-4), sy = Math.max((t[3] - t[1]) * RAD, 1e-4);
      return Math.log(Math.max(W / sx, H / sy) * 1.06);
    }
    // fit the mountain's box into its square
    var b = g.bbox, span = Math.max((b[2] - b[0]) * Math.cos(g.lat * RAD), b[3] - b[1]) * RAD;
    return Math.log(L.size * 0.8 / Math.max(span, 1e-4));
  }

  function resize() {
    var r = hero.getBoundingClientRect();
    DPR = Math.min(window.devicePixelRatio || 1, 2);
    W = r.width; H = r.height;
    canvas.width = Math.round(W * DPR); canvas.height = Math.round(H * DPR);
    layout();
    if (view.geo && !anim) { var a = aim(view.geo); view.lon = a.lon; view.lat = a.lat; view.z = zMountain(view.geo); }
    else if (!view.geo && !anim) view.z = zGlobe();
    draw();
  }

  // ---- orthographic projection about (lon0, lat0)
  var P = { l0: 0, s0: 0, c0: 1, R: 1, fx: 0, fy: 0 };
  function setProj() {
    var f = focus();
    P.l0 = view.lon * RAD; P.s0 = Math.sin(view.lat * RAD); P.c0 = Math.cos(view.lat * RAD);
    P.R = Math.exp(view.z); P.fx = f.x; P.fy = f.y;
  }

  function path(lines, step) {
    ctx.beginPath();
    var R = P.R, fx = P.fx, fy = P.fy, s0 = P.s0, c0 = P.c0, l0 = P.l0;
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
    for (k = -180; k < 180; k += 15) {
      l = []; for (j = -80; j <= 80; j += 2) l.push(k * RAD, j * RAD); grat.push(l);
    }
    for (j = -75; j <= 75; j += 15) {
      l = []; for (k = -180; k <= 180; k += 2) l.push(k * RAD, j * RAD); grat.push(l);
    }
    return grat;
  }

  function ink(a) { return 'rgba(214,226,240,' + a.toFixed(3) + ')'; }

  function draw() {
    if (!W) return;
    setProj();
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    var R = P.R, zg = zGlobe();
    // the world fades as we close in on a mountain (gone by ~200 km across)
    var close = Math.max(0, Math.min(1, (view.z - zg - 2.2) / 3.2));
    var wa = 1 - close;
    if (wa > 0.01) {
      if (R < Math.max(W, H) * 1.5) {
        ctx.beginPath(); ctx.arc(P.fx, P.fy, R, 0, Math.PI * 2);
        ctx.fillStyle = ink(0.025 * wa); ctx.fill();
        ctx.lineWidth = 1; ctx.strokeStyle = ink(0.22 * wa); ctx.stroke();
      }
      ctx.lineWidth = 1;
      path(graticule(), 2); ctx.strokeStyle = ink(0.08 * wa); ctx.stroke();
      if (world) {
        path(world.states, 2); ctx.strokeStyle = ink(0.18 * wa); ctx.stroke();
        path(world.borders, 2); ctx.strokeStyle = ink(0.26 * wa); ctx.stroke();
        path(world.coast, 2); ctx.strokeStyle = ink(0.46 * wa); ctx.stroke();
      }
    }
    var g = view.geo;
    if (g && view.a > 0.01) {
      // the mountain itself: contours, then runs, then lifts; shown as the zoom arrives
      var ma = view.a * Math.max(0, Math.min(1, (view.z - zMountain(g) + 2.4) / 2.0));
      if (ma > 0.01) {
        ctx.lineWidth = 1;
        // filling the window the topo leads and the runs and lifts step back a little
        path(g.contours, 2); ctx.strokeStyle = ink((L.full ? 0.28 : 0.16) * ma); ctx.stroke();
        path(g.runs, 2); ctx.strokeStyle = ink((L.full ? 0.2 : 0.3) * ma); ctx.stroke();
        ctx.lineWidth = 1.5;
        path(g.lifts, 2); ctx.strokeStyle = ink((L.full ? 0.42 : 0.68) * ma); ctx.stroke();
        // a soft round edge instead of the topo box's square one (it widens away as the zoom leaves);
        // filling the window it sits past the corners, so the topo reaches every edge
        var half = L.full ? Math.hypot(W, H) / 2 : L.size;
        var out = half * ((L.full ? 1.35 : 0.85) + (1 - ma) * 4);
        var fade = ctx.createRadialGradient(P.fx, P.fy, half * (L.full ? 1.05 : 0.4), P.fx, P.fy, out);
        fade.addColorStop(0, '#000'); fade.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.globalCompositeOperation = 'destination-in';
        ctx.fillStyle = fade; ctx.fillRect(0, 0, W, H);
        if (L.full && L.copy) {
          // the lines step back behind the copy so the words stay easy to read
          var k = L.copy, s = ctx.createLinearGradient(k.l - 80, 0, k.r + 120, 0);
          s.addColorStop(0, 'rgba(0,0,0,0)'); s.addColorStop(0.15, 'rgba(0,0,0,.6)');
          s.addColorStop(0.8, 'rgba(0,0,0,.6)'); s.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.globalCompositeOperation = 'destination-out';
          ctx.fillStyle = s; ctx.fillRect(k.l - 80, 0, k.r - k.l + 200, Math.min(H, k.b + 40));
        }
        ctx.globalCompositeOperation = 'source-over';
      }
      label(g, view.a);
    }
    // a square marker on the mountain we are heading to, gone once its map is in
    var m = view.mark;
    if (m && view.mk > 0.01) {
      var near = g === m && !m.empty ? Math.max(0, Math.min(1, (view.z - zMountain(m) + 2.4) / 2.0)) : 0;
      var q = project(m.lon, m.lat), da = view.mk * (1 - near);
      if (q && da > 0.01) {
        ctx.fillStyle = 'rgba(56,255,106,' + (0.9 * da).toFixed(3) + ')';
        ctx.fillRect(q.x - 3, q.y - 3, 6, 6);
        ctx.strokeStyle = 'rgba(56,255,106,' + (0.35 * da).toFixed(3) + ')';
        ctx.lineWidth = 1;
        ctx.strokeRect(q.x - 8.5, q.y - 8.5, 17, 17);
      }
    }
  }

  function project(lon, lat) {
    var lam = lon * RAD - P.l0, phi = lat * RAD, cp = Math.cos(phi), sp = Math.sin(phi), cl = Math.cos(lam);
    if (P.s0 * sp + P.c0 * cp * cl < 0) return null;
    return { x: P.fx + P.R * cp * Math.sin(lam), y: P.fy - P.R * (P.c0 * sp - P.s0 * cp * cl) };
  }

  function label(g, a) {
    var t = g.name.toUpperCase(), c = Math.abs(g.lat).toFixed(2) + '°' + (g.lat >= 0 ? 'N' : 'S') + '  ' +
      Math.abs(g.lon).toFixed(2) + '°' + (g.lon >= 0 ? 'E' : 'W');
    var x = P.fx, y = Math.min(P.fy + L.size / 2 + 18, H - 30);
    if (W < 820) return;  // on a phone the board covers the mountain; the slide caption names it
    ctx.textAlign = 'center';
    // filling the window: under the copy, at the foot of the hero
    if (L.full && L.copy) { x = L.copy.l; y = Math.min(Math.max(L.copy.b + 52, H * 0.86 - 30), H - 30); ctx.textAlign = 'left'; }
    ctx.font = '600 11px ui-monospace,SFMono-Regular,Menlo,monospace';
    ctx.fillStyle = ink(0.7 * a);
    ctx.fillText(t.split('').join(' '), x, y);
    ctx.font = '400 11px ui-monospace,SFMono-Regular,Menlo,monospace';
    ctx.fillStyle = ink(0.45 * a);
    ctx.fillText(c, x, y + 16);
  }

  // ---- flights
  function ease(t) { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }
  function clamp01(t) { return t < 0 ? 0 : t > 1 ? 1 : t; }

  // great-circle interpolation between two lon/lat points (deg)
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

  function flyTo(g) {
    if (!g) return;
    var from = { lon: view.lon, lat: view.lat, z: view.z, geo: view.geo, a: view.a };
    var z1 = zMountain(g), zg = zGlobe(), to = aim(g), arc = slerp(from, to);
    if (still || !W) {
      view.lon = to.lon; view.lat = to.lat; view.z = z1; view.geo = g; view.a = 1; view.mark = g; view.mk = 1; draw();
      return;
    }
    // how far out to pull: the whole globe for a long hop, a region for a neighbour
    var zMid = Math.max(zg, Math.min(Math.min(from.z, z1) - 2, Math.log(Math.min(W, H) / (8 * Math.max(arc.d, 1e-4)))));
    var t0 = performance.now(), swap = false;
    if (anim) cancelAnimationFrame(anim);
    function step(now) {
      // three acts: pull out (0-.42), turn (.25-.75, mostly while out), close in (.58-1)
      var t = clamp01((now - t0) / FLY);
      if (t < 0.42) view.z = from.z + (zMid - from.z) * ease(t / 0.42);
      else if (t > 0.58) view.z = zMid + (z1 - zMid) * ease((t - 0.58) / 0.42);
      else view.z = zMid;
      var c = arc.at(ease(clamp01((t - 0.25) / 0.5)));
      view.mark = g; view.mk = clamp01((t - 0.2) / 0.2);
      view.lon = c.lon; view.lat = c.lat;
      // the old mountain fades out over the first third, the new one in over the last
      if (t < 0.4) { view.geo = from.geo; view.a = from.a * (1 - t / 0.4); }
      else { if (!swap) { view.geo = g; swap = true; } view.a = clamp01((t - 0.55) / 0.45); }
      draw();
      anim = t < 1 ? requestAnimationFrame(step) : null;
      canvas.setAttribute('data-at', anim ? 'flying' : g.name);
    }
    anim = requestAnimationFrame(step);
  }

  function go(k) {
    geoOf(k).then(flyTo).catch(function (e) { console.warn('globe: holding where it is', e); });
  }

  stage.addEventListener('stage:change', function (ev) { go(ev.detail.to); });
  window.addEventListener('resize', resize);
  // the copy's height (and so the free space) settles once the web font is in
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(resize);

  resize();
  load(root + 'assets/geo/world.json').then(function (w) {
    world = { coast: decode(w.coast, w.unit, 0, 0), borders: decode(w.borders, w.unit, 0, 0), states: decode(w.states, w.unit, 0, 0) };
    draw();
  }).catch(function (e) { console.warn('globe: no world outline', e); }).then(function () {
    // open on the whole globe, then settle on the first mountain
    var on = 0;
    for (var i = 0; i < slides.length; i++) if (slides[i].classList.contains('on')) on = i;
    go(on);
  });
})();
