// Pure curve maths. No After Effects and no screen code, so it can be tested and reused in UXP.
(function (root) {
  'use strict';
  const EPS = 1e-6, clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  const clampInf = i => clamp(i, 0.1, 100);
  const cloneKeys = keys => keys.map(k => Object.assign({}, k, {
    v: k.v && k.v.slice(), ei: k.ei && k.ei.map(e => e.slice()), eo: k.eo && k.eo.map(e => e.slice()) }));

  function arcLength(a, b) {
    const n = a.v.length, so = a.so || [], si = b.si || [];
    const p = i => [a.v[i], a.v[i] + (so[i] || 0), b.v[i] + (si[i] || 0), b.v[i]];
    const P = Array.from({ length: n }, (_, i) => p(i));
    if (P.every((q, i) => !(so[i] || 0) && !(si[i] || 0))) return Math.hypot(...P.map(q => q[3] - q[0]));
    let len = 0; const N = 128; // Simpson's rule on speed along the path
    for (let j = 0; j <= N; j++) {
      const t = j / N, u = 1 - t;
      const d = Math.hypot(...P.map(q => 3 * (u * u * (q[1] - q[0]) + 2 * u * t * (q[2] - q[1]) + t * t * (q[3] - q[2]))));
      len += d * (j === 0 || j === N ? 1 : j % 2 ? 4 : 2);
    }
    return len / (3 * N);
  }
  // Joined Position has one easing for X, Y and Z, so it is shown as distance travelled along its path.
  function distances(keys) {
    const d = [0];
    for (let i = 1; i < keys.length; i++) d.push(d[i - 1] + arcLength(keys[i - 1], keys[i]));
    return d;
  }

  function buildCurves(layerId, prop) {
    const uid = layerId + ':' + prop.path.join('.');
    const mk = (dims, name) => ({ id: uid + '/' + dims.join(''), uid, layer: layerId, prop, dims, name, kind: prop.kind });
    if (prop.kind === 't') return [];
    if (prop.kind === 's') return [mk([0], prop.label + ' (distance)')];
    if (prop.dims === 1) return [mk([0], prop.label)];
    const all = Array.from({ length: prop.dims }, (_, i) => i), near = (a, b) => Math.abs(a - b) < 1e-4;
    const linked = prop.keys.every(k => all.every(d => near(k.v[d], k.v[0]) &&
      near(k.ei[d][0], k.ei[0][0]) && near(k.ei[d][1], k.ei[0][1]) && near(k.eo[d][0], k.eo[0][0]) && near(k.eo[d][1], k.eo[0][1])));
    return linked ? [mk(all, prop.label)] : all.map(d => mk([d], prop.label + ' ' + 'XYZ'[d]));
  }

  // View of one curve over a key list: value and easing at any key
  function view(curve, keys) {
    const d = curve.dims[0], dist = curve.kind === 's' ? distances(keys) : null;
    const val = k => dist ? dist[k] : keys[k].v[d];
    const has = (k, side) => side === 'o' ? k < keys.length - 1 : k > 0;
    function seg(k, side) {
      const a = side === 'o' ? k : k - 1;
      return { dt: keys[a + 1].t - keys[a].t, dv: val(a + 1) - val(a) };
    }
    function ease(k, side) {
      const key = keys[k], type = side === 'o' ? key.ot : key.it;
      if (type === 'L' && has(k, side)) { const g = seg(k, side); return { type, s: g.dv / g.dt, i: 100 / 6 }; }
      const e = (side === 'o' ? key.eo : key.ei)[d];
      return { type, s: e[0], i: e[1] };
    }
    // Handle position as an offset from its keyframe, in seconds and value units
    function offset(k, side) {
      const e = ease(k, side), x = e.i / 100 * seg(k, side).dt, q = side === 'o' ? 1 : -1;
      return { t: q * x, v: q * x * e.s };
    }
    function setEase(k, side, s, i) {
      if (curve.kind === 's') s = Math.max(0, s);
      const list = side === 'o' ? keys[k].eo : keys[k].ei;
      curve.dims.forEach(n => { list[n] = [s, clampInf(i)]; });
    }
    function bezier(k) { // segment from key k to k+1, null when it holds
      if (keys[k].ot === 'H') return null;
      const a = offset(k, 'o'), t0 = keys[k].t, t3 = keys[k + 1].t, v0 = val(k), v3 = val(k + 1);
      const b = keys[k + 1].it === 'H' ? { t: -(t3 - t0) / 6, v: -(v3 - v0) / 6 } : offset(k + 1, 'i');
      return [t0, v0, t0 + a.t, v0 + a.v, t3 + b.t, v3 + b.v, t3, v3];
    }
    function linked(k) {
      if (!has(k, 'i') || !has(k, 'o')) return false;
      const a = ease(k, 'i'), b = ease(k, 'o');
      return a.type === 'B' && b.type === 'B' && Math.abs(a.s - b.s) <= 1e-4 * Math.max(1, Math.abs(a.s));
    }
    return { keys, val, has, seg, ease, offset, setEase, bezier, linked, n: keys.length };
  }

  function valueAt(curve, keys, t) {
    const w = view(curve, keys);
    if (t <= keys[0].t) return w.val(0);
    if (t >= keys[w.n - 1].t) return w.val(w.n - 1);
    let k = 0; while (keys[k + 1].t <= t) k++;
    const b = w.bezier(k); if (!b) return w.val(k);
    const f = (o, u) => { const m = 1 - u; return m * m * m * b[o] + 3 * m * m * u * b[o + 2] + 3 * m * u * u * b[o + 4] + u * u * u * b[o + 6]; };
    let lo = 0, hi = 1;
    for (let i = 0; i < 50; i++) { const m = (lo + hi) / 2; if (f(0, m) < t) lo = m; else hi = m; }
    return f(1, (lo + hi) / 2);
  }

  // sel: Map(curve -> array of key indices). Every edit returns Map(uid -> new key list) and leaves the input alone.
  function edit(sel, fn) {
    const out = new Map(), touched = new Map();
    sel.forEach((ks, c) => {
      if (!out.has(c.uid)) out.set(c.uid, cloneKeys(c.prop.keys));
      touched.set(c.uid, c.prop);
    });
    fn(out);
    return out;
  }
  const isFlat = dv => Math.abs(dv) < 1e-9;

  /* grab: {curve,k,side}; dInf: change in influence; dV: change in handle value on the grabbed curve.
     mode: 'free' | 'angle' | 'length'; single: leave the other side of the key alone. */
  function dragHandles(sel, grab, dInf, dV, mode, single, same) {
    const gs = view(grab.curve, grab.curve.prop.keys).seg(grab.k, grab.side);
    const frac = same || isFlat(gs.dv) ? null : dV / gs.dv;
    return edit(sel, out => sel.forEach((ks, c) => {
      const base = view(c, c.prop.keys), w = view(c, out.get(c.uid)), side = grab.side, other = side === 'o' ? 'i' : 'o';
      ks.forEach(k => {
        if (!base.has(k, side)) return;
        const e = base.ease(k, side); if (e.type !== 'B') return;
        const g = base.seg(k, side), q = side === 'o' ? 1 : -1;
        const pair = !single && base.has(k, other) && base.ease(k, other).type === 'B';
        if (mode === 'length') {
          w.setEase(k, side, e.s, e.i + dInf);
          if (pair) { const f = base.ease(k, other); w.setEase(k, other, f.s, f.i + dInf); }
          return;
        }
        const i = clampInf(e.i + (mode === 'angle' ? 0 : dInf));
        const move = frac === null || isFlat(g.dv) ? dV : frac * g.dv;
        const s = q * (base.offset(k, side).v + move) / (i / 100 * g.dt);
        w.setEase(k, side, s, i);
        if (pair && base.linked(k)) w.setEase(k, other, c.kind === 's' ? Math.max(0, s) : s, base.ease(k, other).i);
      });
    }));
  }

  // The size and direction of the move a selection belongs to; decides how far each curve follows
  function reference(c, ks) {
    const w = view(c, c.prop.keys);
    if (ks.length > 1) {
      const net = w.val(Math.max(...ks)) - w.val(Math.min(...ks));
      if (!isFlat(net)) return net;
      const vs = ks.map(w.val), r = Math.max(...vs) - Math.min(...vs);
      if (!isFlat(r)) return r;
    }
    const k = ks[0];
    if (w.has(k, 'i') && !isFlat(w.seg(k, 'i').dv)) return w.seg(k, 'i').dv;
    return w.has(k, 'o') ? w.seg(k, 'o').dv : 0;
  }
  const limit = (prop, v) => clamp(v, prop.lo === null || prop.lo === undefined ? -Infinity : prop.lo, prop.hi === null || prop.hi === undefined ? Infinity : prop.hi);

  function retime(out, sel, newTime) { // moves keys, replaces any unselected key they land on, keeps order
    const picked = new Map();
    sel.forEach((ks, c) => { if (!picked.has(c.uid)) picked.set(c.uid, new Set()); ks.forEach(k => picked.get(c.uid).add(k)); });
    picked.forEach((set, uid) => {
      let keys = out.get(uid);
      set.forEach(k => { keys[k].t = newTime(keys[k].t); });
      const taken = [];
      const mine = keys.filter((x, i) => set.has(i)).filter(x => { if (taken.some(t => Math.abs(t - x.t) < 1e-5)) return false; taken.push(x.t); return true; });
      const rest = keys.filter((x, i) => !set.has(i) && !taken.some(t => Math.abs(t - x.t) < 1e-5));
      keys = rest.concat(mine).sort((a, b) => a.t - b.t);
      out.set(uid, keys);
    });
  }
  function dragKeys(sel, grab, dT, dV, same) {
    const ref = reference(grab, sel.get(grab)), frac = same || isFlat(ref) ? null : dV / ref;
    return edit(sel, out => {
      sel.forEach((ks, c) => {
        if (c.kind === 's' || grab.kind === 's') return;
        const r = reference(c, ks), move = c === grab || frac === null || isFlat(r) ? dV : frac * r, keys = out.get(c.uid);
        ks.forEach(k => c.dims.forEach(d => { keys[k].v[d] = limit(c.prop, c.prop.keys[k].v[d] + move); }));
      });
      if (dT) retime(out, sel, t => t + dT);
    });
  }

  function setType(sel, type) {
    return edit(sel, out => {
      const each = fn => sel.forEach((ks, c) => { const base = view(c, c.prop.keys), keys = out.get(c.uid); ks.forEach(k => fn(c, base, keys, k)); });
      if (type === 'linear') return each((c, base, keys, k) => { keys[k].it = 'L'; keys[k].ot = 'L'; });
      if (type === 'step') return each((c, base, keys, k) => { keys[k].ot = 'H'; });
      // X, Y and Z share one key type, so first store the look of every dimension, then smooth the chosen ones
      each((c, base, keys, k) => {
        const key = keys[k]; if (key.it === 'B' && key.ot === 'B') return;
        key.ei.forEach((_, d) => {
          const v = view({ dims: [d], kind: c.kind }, c.prop.keys);
          [['i', 'ei'], ['o', 'eo']].forEach(([side, list]) => { if (v.has(k, side)) { const e = v.ease(k, side); key[list][d] = e.type === 'H' ? [0, 100 / 3] : [e.s, e.i]; } });
        });
      });
      each((c, base, keys, k) => { keys[k].it = 'B'; keys[k].ot = 'B'; });
      each((c, base, keys, k) => {
        let s = 0;
        if (base.has(k, 'i') && base.has(k, 'o') && base.keys[k - 1].ot !== 'H') {
          const a = base.seg(k, 'i'), b = base.seg(k, 'o'), sa = a.dv / a.dt, sb = b.dv / b.dt;
          // Flow through, but never so steep that the curve overshoots its keyframes
          if (sa * sb > 0) s = Math.sign(sa) * Math.min(Math.abs((a.dv + b.dv) / (a.dt + b.dt)), 3 * Math.abs(sa), 3 * Math.abs(sb));
        }
        const w = view(c, keys); w.setEase(k, 'i', s, 100 / 3); w.setEase(k, 'o', s, 100 / 3);
      });
    });
  }

  /* Number boxes. "12" and "=-5" set, "+3" and "-3" adjust. The boxes show a true minus sign (U+2212),
     so editing a displayed negative number still sets it. */
  function parseEntry(text) {
    text = String(text).trim().replace(',', '.');
    let m = /^([+-])\s*(\d*\.?\d+)$/.exec(text);
    if (m) return { rel: true, x: (m[1] === '-' ? -1 : 1) * parseFloat(m[2]) };
    m = /^=?\s*([+\-\u2212]?)\s*(\d*\.?\d+|\d+\.)$/.exec(text);
    return m ? { rel: false, x: (m[1] && m[1] !== '+' ? -1 : 1) * parseFloat(m[2]) } : null;
  }
  const FIELDS = ['keyTime', 'keyValue', 'leftTime', 'leftValue', 'rightTime', 'rightValue'];
  function readField(c, k, field, fd, start) {
    const w = view(c, c.prop.keys);
    if (field === 'keyTime') return (w.keys[k].t + (start || 0)) / fd;
    if (field === 'keyValue') return w.val(k);
    const side = field[0] === 'l' ? 'i' : 'o';
    if (!w.has(k, side) || w.ease(k, side).type !== 'B') return null;
    const o = w.offset(k, side);
    return /Time/.test(field) ? o.t / fd : o.v;
  }
  function setField(sel, field, entry, fd, start) {
    const next = cur => entry.rel ? cur + entry.x : entry.x;
    return edit(sel, out => {
      if (field === 'keyTime') return retime(out, sel, t => next((t + (start || 0)) / fd) * fd - (start || 0));
      sel.forEach((ks, c) => {
        const base = view(c, c.prop.keys), w = view(c, out.get(c.uid));
        ks.forEach(k => {
          if (field === 'keyValue') {
            if (c.kind !== 's') c.dims.forEach(d => { w.keys[k].v[d] = limit(c.prop, next(c.prop.keys[k].v[d])); });
            return;
          }
          const cur = readField(c, k, field, fd, start); if (cur === null) return;
          const side = field[0] === 'l' ? 'i' : 'o', q = side === 'o' ? 1 : -1, g = base.seg(k, side), o = base.offset(k, side);
          const timeBox = /Time/.test(field), x = next(cur);
          const i = timeBox ? clampInf(q * x * fd / g.dt * 100) : base.ease(k, side).i;
          const s = q * (timeBox ? o.v : x) / (i / 100 * g.dt), other = side === 'o' ? 'i' : 'o';
          w.setEase(k, side, s, i);
          if (base.linked(k)) w.setEase(k, other, s, base.ease(k, other).i);
        });
      });
    });
  }
  function removeKeys(sel) {
    return edit(sel, out => {
      const gone = new Map();
      sel.forEach((ks, c) => { if (!gone.has(c.uid)) gone.set(c.uid, new Set()); ks.forEach(k => gone.get(c.uid).add(k)); });
      gone.forEach((set, uid) => out.set(uid, out.get(uid).filter((_, i) => !set.has(i))));
    });
  }

  // Smallest set of changes that turns the old keys into the new ones. Keys carry .o, their original index.
  function makeOp(layer, prop, keys) {
    const op = { layer, path: prop.path, name: prop.name, n: prop.keys.length, set: [], move: [], del: [] };
    const near = (a, b) => a.length === b.length && a.every((x, i) => Array.isArray(x) ? near(x, b[i]) : Math.abs(x - b[i]) < EPS);
    const kept = new Set(keys.map(k => k.o));
    prop.keys.forEach((_, i) => { if (!kept.has(i)) op.del.push(i + 1); });
    const moved = keys.map(k => Math.abs(k.t - prop.keys[k.o].t) > EPS);
    const shape = moved.some(Boolean) || op.del.length;
    keys.forEach((k, i) => {
      const old = prop.keys[k.o];
      if (moved[i]) op.move.push({ k: k.o + 1, t: k.t });
      if (!k.v) return;
      const dv = !near(k.v, old.v), de = k.it !== old.it || k.ot !== old.ot || !near(k.ei, old.ei) || !near(k.eo, old.eo);
      const beside = shape && (moved[i - 1] || moved[i + 1] || (i && keys[i - 1].o !== k.o - 1) || (i < keys.length - 1 && keys[i + 1].o !== k.o + 1));
      if (!dv && !de && !moved[i] && !beside) return;
      const full = d => ({ i: side(d, 'i', i), o: side(d, 'o', i) });
      const E = k.ei.map((_, d) => full(d));
      const rec = { k: k.o + 1, it: k.it, ot: k.ot, ei: E.map(e => e.i), eo: E.map(e => e.o) };
      if (dv) rec.v = k.v;
      op.set.push(rec);
    });
    function side(d, s, i) {
      const e = view({ dims: [d], kind: prop.kind }, keys).ease(i, s);
      return [prop.kind === 's' ? Math.max(0, e.s) : e.s, clampInf(e.i)];
    }
    return op.set.length || op.move.length || op.del.length ? op : null;
  }

  root.Core = { clamp, view, buildCurves, valueAt, distances, dragHandles, dragKeys, setType, parseEntry, readField, setField, removeKeys, makeOp, FIELDS };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.Core;
})(typeof window !== 'undefined' ? window : globalThis);
