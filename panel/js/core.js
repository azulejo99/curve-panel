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
    if (prop.kind === 'x') return [];
    if (prop.kind === 't') return [mk([], prop.label)]; // timing only: masks, colours and text have no single number, so each keyframe sits one step above the last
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
    const timing = curve.kind === 't', val = k => timing ? k + 1 : dist ? dist[k] : keys[k].v[d];
    const has = (k, side) => side === 'o' ? k < keys.length - 1 : k > 0;
    function seg(k, side) {
      const a = side === 'o' ? k : k - 1;
      return { dt: keys[a + 1].t - keys[a].t, dv: val(a + 1) - val(a) };
    }
    function ease(k, side) {
      const key = keys[k], type = side === 'o' ? key.ot : key.it;
      if (timing && (type !== 'B' || !key.ei)) { const g = has(k, side) && seg(k, side); return { type: type === 'H' ? 'H' : 'L', s: g ? g.dv / g.dt : 0, i: 100 / 6 }; }
      if (type === 'L' && has(k, side)) { const g = seg(k, side); return { type, s: g.dv / g.dt, i: 100 / 6 }; }
      const e = (side === 'o' ? key.eo : key.ei)[d || 0];
      return { type, s: e[0], i: e[1] };
    }
    // Handle position as an offset from its keyframe, in seconds and value units
    function offset(k, side) {
      const e = ease(k, side), x = e.i / 100 * seg(k, side).dt, q = side === 'o' ? 1 : -1;
      return { t: q * x, v: q * x * e.s };
    }
    function setEase(k, side, s, i) {
      if (curve.kind !== 'n') s = Math.max(0, s); // travel along a path, or from one shape to the next, never runs backwards
      const list = side === 'o' ? keys[k].eo : keys[k].ei;
      if (timing) list[0] = [s, clampInf(i)];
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

  /* Loops outside the keyframes. Round n (1, 2, ...) of one side as a mapping of the animation itself:
     cycle repeats it, offset repeats it from where it ended, pingpong plays every other round backwards. */
  function loopRound(type, after, n, t0, t1, v0, v1) {
    const D = t1 - t0, q = after ? 1 : -1;
    if (type === 'pingpong' && n % 2) { const about = after ? t1 + (n - 1) / 2 * D : t0 - (n - 1) / 2 * D; return { t: t => 2 * about - t, v: v => v, back: true }; }
    return { t: t => t + q * n * D, v: v => v + (type === 'offset' ? q * n * (v1 - v0) : 0), back: false };
  }
  // The speed with which 'continue' goes on
  function endSpeed(w, after) {
    const k = after ? w.n - 1 : 0, side = after ? 'i' : 'o'; if (w.n < 2) return 0;
    return w.ease(k, side).type === 'H' || (after && w.keys[k - 1].ot === 'H') ? 0 : w.ease(k, side).s;
  }
  // The value including loops
  function loopedAt(curve, keys, t) {
    const w = view(curve, keys), last = w.n - 1, t0 = keys[0].t, t1 = keys[last].t, D = t1 - t0, after = t > t1, type = (curve.prop.loop || [])[after ? 1 : 0];
    if ((t >= t0 && t <= t1) || !type || D < 1e-6) return valueAt(curve, keys, t);
    if (type === 'continue') return w.val(after ? last : 0) + (t - (after ? t1 : t0)) * endSpeed(w, after);
    const past = after ? t - t1 : t0 - t, n = Math.floor(past / D + 1e-9) + 1, r = loopRound(type, after, n, t0, t1, w.val(0), w.val(last)), at = r.t(0), local = r.back ? at - t : t - at; // undo the mapping of time
    return r.v(valueAt(curve, keys, clamp(local, t0, t1)));
  }

  // sel: Map(curve -> array of key indices). Every edit returns Map(uid -> new key list) and leaves the input alone.
  // Keyframes that smooth themselves are kept smooth; follow: also when they are the ones being edited (moves, not changes of easing).
  function edit(sel, fn, follow) {
    const out = new Map(), touched = new Map();
    sel.forEach((ks, c) => {
      if (!out.has(c.uid)) out.set(c.uid, cloneKeys(c.prop.keys));
      touched.set(c.uid, c.prop);
    });
    fn(out); resmooth(sel, out, follow);
    return out;
  }
  /* A keyframe that smooths itself (made by the breakdown slider) has no handles to look after: its direction follows from where it
     and its neighbours are. Level at a peak, otherwise as smooth as possible without going past a neighbour. After Effects has no room for a
     note about this, so it is recognised by its handles: exactly AUTO % long on both sides, and in the calculated direction. */
  const AUTO = 33.4;
  function autoSpeed(w, k) {
    const a = w.seg(k, 'i'), b = w.seg(k, 'o'), p = a.dv / a.dt, q = b.dv / b.dt; if (p * q <= 0) return 0;
    const m = 1.5 * (p * b.dt + q * a.dt) / (a.dt + b.dt), most = 2.99 * Math.min(Math.abs(p), Math.abs(q)); return Math.sign(m) * Math.min(Math.abs(m), most);
  }
  function isAuto(w, k) {
    if (!w.has(k, 'i') || !w.has(k, 'o')) return false; const a = w.ease(k, 'i'), b = w.ease(k, 'o'); if (a.type !== 'B' || b.type !== 'B' || Math.abs(a.i - AUTO) > .02 || Math.abs(b.i - AUTO) > .02) return false;
    const s = autoSpeed(w, k), e = 5e-3 * Math.max(.05, Math.abs(s), Math.abs(w.seg(k, 'i').dv / w.seg(k, 'i').dt)); return Math.abs(a.s - s) < e && Math.abs(b.s - s) < e;
  }
  function makeAuto(w, k) { const s = autoSpeed(w, k); w.keys[k].it = w.keys[k].ot = 'B'; w.setEase(k, 'i', s, AUTO); w.setEase(k, 'o', s, AUTO); }
  function resmooth(sel, out, follow) {
    const mine = new Map(), props = new Map(); sel.forEach((ks, c) => { props.set(c.uid, c); if (!mine.has(c.uid)) mine.set(c.uid, new Set()); ks.forEach(k => mine.get(c.uid).add(k)); });
    props.forEach((c, uid) => { if (c.kind === 't') return; const old = c.prop.keys, now = out.get(uid);
      (c.kind === 's' ? [0] : old[0] ? old[0].v.map((_, d) => d) : []).forEach(d => {
        const was = view({ dims: [d], kind: c.kind }, old); let w = null;
        now.forEach((key, k) => { if (key.ins || (!follow && mine.get(uid).has(key.o)) || !k || k === now.length - 1 || key.it !== 'B' || key.ot !== 'B' || !isAuto(was, key.o)) return; w = w || view({ dims: [d], kind: c.kind }, now); makeAuto(w, k); });
      });
    });
  }
  /* The breakdown sliders. For every curve with two selected neighbours: one new self-smoothing keyframe between them, u of the way in time and f of
     the way in value (0 is the first keyframe, 1 the last, past those is overshoot). With a keyframe already there, that one changes instead.
     Without f or u, that direction stays as it is, or starts halfway. */
  function middles(sel) {
    const list = [];
    sel.forEach((sorted, c) => { const ks = sorted.slice().sort((a, b) => a - b), n = ks.length, near = ks.every((k, i) => !i || k === ks[i - 1] + 1); if (c.kind === 't' || !near) return;
      if (n === 2 && c.prop.keys[ks[1]].t > c.prop.keys[ks[0]].t) list.push({ c, a: ks[0], fresh: true });
      else if ((n === 3 || (n === 1 && ks[0] > 0 && ks[0] < c.prop.keys.length - 1))) list.push({ c, a: n === 3 ? ks[0] : ks[0] - 1, fresh: false }); });
    return list;
  }
  function middleAt(sel) { // where the middle keyframes are now, as fractions { f, u }: null when there is nothing to work on, NaN when they differ
    const l = middles(sel); if (!l.length) return null;
    const one = (list, e) => { list = list.filter(x => x !== null); return !list.length ? null : list.every(x => Math.abs(x - list[0]) < e) ? list[0] : NaN; };
    return { f: one(l.map(({ c, a, fresh }) => { if (fresh) return .5; if (c.kind !== 'n') return null; const w = view(c, c.prop.keys), D = w.val(a + 2) - w.val(a); return isFlat(D) ? null : (w.val(a + 1) - w.val(a)) / D; }), .005),
      u: one(l.map(({ c, a, fresh }) => { const k = c.prop.keys; return fresh ? .5 : (k[a + 1].t - k[a].t) / (k[a + 2].t - k[a].t); }), .03) }; // times sit on whole frames, so they rarely match exactly
  }
  function breakdown(sel, f, fd, start, u) {
    const none = x => x === null || x === undefined, F = none(f) ? .5 : f, spotAt = (t0, t1) => clamp(Math.round((t0 + (none(u) ? .5 : u) * (t1 - t0) + start) / fd) * fd - start, Math.ceil((t0 + start) / fd + 1 - 1e-6) * fd - start, Math.floor((t1 + start) / fd - 1 + 1e-6) * fd - start); // on a frame, never on a neighbour
    const jobs = new Map(), out = new Map(); middles(sel).forEach(j => { if (!jobs.has(j.c.uid)) jobs.set(j.c.uid, []); jobs.get(j.c.uid).push(j); });
    jobs.forEach((list, uid) => {
      const prop = list[0].c.prop, old = prop.keys; let keys = cloneKeys(old);
      [...new Set(list.filter(j => j.fresh).map(j => j.a))].sort((a, b) => b - a).forEach(a => { // from the back, so the numbers before it stay right
        const t0 = old[a].t, t1 = old[a + 1].t, t = spotAt(t0, t1), c = Object.assign({}, list[0].c, { prop: Object.assign({}, prop, { keys }) }); if (t - t0 < fd * .5 || t1 - t < fd * .5) return;
        let from = t;
        if (prop.kind === 's') { // joined Position: the spot that far along its path
          const w = view(c, keys), lo = w.val(a), D = w.val(a + 1) - lo, g = clamp(F, .02, .98); if (isFlat(D) || keys[a].ot === 'H') return;
          let x = t0, y = t1; for (let i = 0; i < 40; i++) { const m = (x + y) / 2; if (valueAt(c, keys, m) < lo + g * D) x = m; else y = m; } from = clamp((x + y) / 2, t0 + 2e-3, t1 - 2e-3);
        }
        const r = insertKey(c, from); if (!r) return; keys = r.get(uid); keys[a + 1].t = t; keys[a + 1].o = a;
      });
      const spot = new Map(); keys.forEach((k, i) => { if (!k.ins) spot.set(k.o, i); }); let done = false;
      list.forEach(({ c, a, fresh }) => {
        const k = spot.get(a) + 1; if (fresh && !keys[k].ins) return; done = true;
        if (!fresh && !none(u)) { const t = spotAt(keys[k - 1].t, keys[k + 1].t); if (t > keys[k - 1].t && t < keys[k + 1].t) keys[k].t = t; }
        if (c.kind === 'n' && (fresh || !none(f))) { const from = keys[k - 1].v, to = keys[k + 1].v; c.dims.forEach(d => { keys[k].v[d] = limit(prop, from[d] + F * (to[d] - from[d])); }); }
        const w = view(c, keys);
        [[k - 1, 'o'], [k + 1, 'i']].forEach(([n, side]) => { // the outer two: a straight or holding side becomes a soft one, a handle stays as it was
          const key = keys[n], bare = old[key.o][side === 'o' ? 'ot' : 'it']; if (!fresh) return;
          const was = view(c, old).ease(key.o, side); if (bare !== 'B') { if (side === 'o') key.ot = 'B'; else key.it = 'B'; w.setEase(n, side, 0, 100 / 3); } else w.setEase(n, side, was.s, was.i);
        });
        makeAuto(w, k);
      });
      if (done) out.set(uid, keys);
    });
    return out.size ? out : null;
  }
  const isFlat = dv => Math.abs(dv) < 1e-9;

  /* grab: {curve,k,side}; dInf: change in influence; dV: change in handle value on the grabbed curve.
     mode: 'free' | 'angle' | 'length'; single: move only the grabbed side.
     The first and last selected keys belong together, whatever lies between them: the handle at the far end moves as a mirror image. */
  function dragHandles(sel, grab, dInf, dV, mode, single, same) {
    const gs = view(grab.curve, grab.curve.prop.keys).seg(grab.k, grab.side);
    const frac = same || isFlat(gs.dv) ? null : dV / gs.dv;
    return edit(sel, out => sel.forEach((ks, c) => {
      const base = view(c, c.prop.keys), w = view(c, out.get(c.uid)), side = grab.side, other = side === 'o' ? 'i' : 'o', step = side === 'o' ? 1 : -1;
      const bez = (k, s) => base.has(k, s) && base.ease(k, s).type === 'B';
      const inf = i => clampInf(i + (mode === 'angle' ? 0 : dInf));
      const slope = (k, s, sign) => { // new speed of one handle after its share of the drag; sign -1 mirrors it
        const e = base.ease(k, s), g = base.seg(k, s), move = sign * (frac === null || isFlat(g.dv) ? dV : frac * g.dv);
        return (s === 'o' ? 1 : -1) * (base.offset(k, s).v + move) / (inf(e.i) / 100 * g.dt);
      };
      ks.forEach(k => {
        const near = bez(k, side), far = !single && bez(k, other) && ks.some(x => (k - x) * step > 0), pair = near && !single && bez(k, other);
        if (mode === 'length') {
          if (near) { const e = base.ease(k, side); w.setEase(k, side, e.s, e.i + dInf); }
          if (pair || far) { const e = base.ease(k, other); w.setEase(k, other, e.s, e.i + dInf); }
          return;
        }
        const s = near ? slope(k, side, 1) : 0;
        if (near) w.setEase(k, side, s, inf(base.ease(k, side).i));
        // A smooth key stays smooth, except at a peak where each side follows its own direction
        const peak = pair && base.seg(k, 'i').dv * base.seg(k, 'o').dv < 0 && !(c === grab.curve && k === grab.k);
        if (pair && base.linked(k) && !(far && peak)) { const e = base.ease(k, other); w.setEase(k, other, s, far ? inf(e.i) : e.i); }
        else if (far) w.setEase(k, other, slope(k, other, -1), inf(base.ease(k, other).i));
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
  // Which keys count as selected in an edited list: marked ones if the edit made new keys, otherwise the original picks
  const isPicked = (keys, key, ks) => keys.some(k => k.mark) ? !!key.mark : ks.includes(key.o);

  function duplicateKeys(sel, grab, dT, dV, same) {
    const moved = dragKeys(sel, grab, 0, dV, same);
    return edit(sel, out => {
      if (Math.abs(dT) < EPS) return; // a copy exactly on top of its original would just replace it
      const picked = new Map();
      sel.forEach((ks, c) => { if (!picked.has(c.uid)) picked.set(c.uid, new Set()); ks.forEach(k => picked.get(c.uid).add(k)); });
      picked.forEach((set, uid) => {
        const copies = moved.get(uid).filter((_, i) => set.has(i)).map(k => Object.assign(k, { t: k.t + dT, dup: true, mark: true }));
        out.set(uid, out.get(uid).filter(k => !copies.some(x => Math.abs(x.t - k.t) < 1e-5)).concat(copies).sort((a, b) => a.t - b.t));
      });
    });
  }

  // One key becomes two, sliding apart along its own handles, with a straight run between them
  function splitKeys(sel, dT, fd) {
    return edit(sel, out => {
      const picked = new Map();
      sel.forEach((ks, c) => { if (c.kind !== 'n') return; if (!picked.has(c.uid)) picked.set(c.uid, { prop: c.prop, set: new Set() }); ks.forEach(k => picked.get(c.uid).set.add(k)); });
      picked.forEach(({ prop, set }, uid) => {
        const old = prop.keys, list = [];
        out.get(uid).forEach((key, k) => {
          if (!set.has(k)) return list.push(key);
          // Neighbours that split too also move towards this key, so share the gap
          const room = j => old[j] ? Math.abs(old[j].t - key.t) / (set.has(j) ? 2 : 1) - fd * (set.has(j) ? .5 : 1) : Infinity;
          const most = Math.min(room(k - 1), room(k + 1), k === 0 && key.t > 0 ? key.t : Infinity);
          const d = Math.min(Math.abs(dT), Math.floor(most / fd + 1e-6) * fd);
          if (d < fd / 2) { key.mark = true; return list.push(key); }
          const a = cloneKeys([key])[0], b = cloneKeys([key])[0];
          a.t = key.t - d; b.t = key.t + d; a.mark = b.mark = b.dup = true;
          key.v.forEach((_, n) => {
            const w = view({ dims: [n], kind: prop.kind }, old), i = w.has(k, 'i') && w.ease(k, 'i'), o = w.has(k, 'o') && w.ease(k, 'o');
            const slope = e => e && e.type !== 'H' ? e.s : 0, si = i ? slope(i) : slope(o), so = o ? slope(o) : slope(i);
            a.v[n] = limit(prop, key.v[n] - si * d); b.v[n] = limit(prop, key.v[n] + so * d);
            const run = (b.v[n] - a.v[n]) / (2 * d);
            a.ei[n] = i ? [i.type === 'H' ? 0 : i.s, i.i] : [run, 100 / 3]; b.eo[n] = o ? [o.type === 'H' ? 0 : o.s, o.i] : [run, 100 / 3];
            a.eo[n] = [run, 100 / 3]; b.ei[n] = [run, 100 / 3];
          });
          a.ot = 'B'; b.it = 'B'; list.push(a, b);
        });
        out.set(uid, list);
      });
    });
  }

  // ---------- separating Position ----------
  const cubic = (a, b, c, d, u) => { const m = 1 - u; return m * m * m * a + 3 * m * m * u * b + 3 * m * u * u * c + u * u * u * d; };
  /* Joined Position has one easing along its path. This works out the easing X, Y and Z each need to keep the same motion.
     On a straight path the result is exact; on a curved path each dimension gets the closest fitting curve. */
  function separated(prop, dims) {
    const keys = prop.keys, w = view({ dims: [0], kind: 's' }, keys), n = keys.length;
    const out = Array.from({ length: dims }, (_, d) => keys.map(k => ({ t: k.t, v: k.v[d], it: k.it, ot: k.ot, ei: [[0, 100 / 3]], eo: [[0, 100 / 3]] })));
    for (let k = 0; k < n - 1; k++) {
      const a = keys[k], b = keys[k + 1], g = w.seg(k, 'o'); if (a.ot === 'H') continue;
      const all = a.v.map((_, i) => i), so = all.map(i => (a.so || [])[i] || 0), si = all.map(i => (b.si || [])[i] || 0), chord = all.map(i => b.v[i] - a.v[i]);
      const len = v => Math.hypot(...v), unit = v => { const l = len(v); return v.map(x => l > 1e-9 ? x / l : 0); }, dot = (x, y) => x.reduce((q, z, i) => q + z * y[i], 0);
      const along = v => len(v) < 1e-6 || (len(chord) > 1e-9 && Math.abs(dot(unit(v), unit(chord)) - 1) < 1e-7);
      const straight = along(so) && along(si.map(x => -x));
      const from = w.ease(k, 'o'), hold = b.it === 'H', to = hold ? { type: 'L', s: g.dv / g.dt, i: 100 / 6 } : w.ease(k + 1, 'i');
      const pick = (...vs) => unit(vs.find(v => len(v) > 1e-6) || chord);
      const u0 = straight ? unit(chord) : pick(so, all.map(i => b.v[i] + si[i] - a.v[i])), u1 = straight ? unit(chord) : pick(si.map(x => -x), all.map(i => b.v[i] - a.v[i] - so[i]));
      let table = null;
      if (!straight) { // where the layer really is over time: easing gives distance, distance gives the point on the path
        const N = 400, pt = u => all.map(i => cubic(a.v[i], a.v[i] + so[i], b.v[i] + si[i], b.v[i], u)), P = [], D = [0];
        for (let j = 0; j <= N; j++) { P.push(pt(j / N)); if (j) D.push(D[j - 1] + len(P[j].map((x, i) => x - P[j - 1][i]))); }
        const bz = [0, from.i / 100 * g.dt, g.dt * (1 - to.i / 100), g.dt], by = [0, bz[1] * from.s, g.dv - to.i / 100 * g.dt * to.s, g.dv];
        table = []; let j = 0;
        for (let q = 0; q <= 200; q++) {
          const d = clamp(cubic(...by, q / 200) / (g.dv || 1), 0, 1) * D[N];
          while (j > 0 && D[j] > d) j--; while (j < N - 1 && D[j + 1] < d) j++;
          const f = (d - D[j]) / ((D[j + 1] - D[j]) || 1); table.push([cubic(...bz, q / 200), P[j].map((x, i) => x + clamp(f, 0, 1) * (P[j + 1][i] - x))]);
        }
      }
      for (let d = 0; d < dims; d++) {
        const A = out[d][k], B = out[d][k + 1], s0 = from.s * u0[d], s1 = to.s * u1[d]; let i0 = from.i, i1 = to.i;
        if (!straight) {
          const miss = (p, q) => { // squared distance between the true motion and a candidate curve
            const X = [0, p / 100 * g.dt, g.dt * (1 - q / 100), g.dt], Y = [a.v[d], a.v[d] + X[1] * s0, b.v[d] - q / 100 * g.dt * s1, b.v[d]];
            let e = 0, j = 0;
            for (let m = 1; m < 32; m++) { const t = cubic(...X, m / 32); while (j < 199 && table[j + 1][0] < t) j++; const [t0, v0] = table[j], [t1, v1] = table[j + 1], f = clamp((t - t0) / ((t1 - t0) || 1), 0, 1); e += (cubic(...Y, m / 32) - v0[d] - f * (v1[d] - v0[d])) ** 2; }
            return e;
          };
          let best = miss(i0, i1);
          for (let p = 5; p <= 100; p += 9.5) for (let q = 5; q <= 100; q += 9.5) { const e = miss(p, q); if (e < best) { best = e; i0 = p; i1 = q; } }
          for (let step = 5; step > .05; step /= 2) for (const [x, y] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) { const p = clampInf(i0 + x * step), q = clampInf(i1 + y * step), e = miss(p, q); if (e < best) { best = e; i0 = p; i1 = q; } }
        }
        A.eo = [[s0, clampInf(i0)]]; B.ei = [[s1, clampInf(i1)]];
        if (!straight) { A.ot = 'B'; if (!hold) B.it = 'B'; }
      }
    }
    return out;
  }

  // ---------- adding a keyframe without changing the curve ----------
  const mix = (a, b, u) => a.map((x, i) => x + (b[i] - x) * u);
  function cut(P, u) { // splits a Bezier in two (de Casteljau); together they trace exactly the original
    const [a, b, c, d] = P, ab = mix(a, b, u), bc = mix(b, c, u), cd = mix(c, d, u), l = mix(ab, bc, u), r = mix(bc, cd, u);
    return { ab, l, m: mix(l, r, u), r, cd };
  }
  function insertKey(curve, t) {
    const old = curve.prop.keys, kind = curve.prop.kind, n = old.length;
    if (old.some(k => Math.abs(k.t - t) < 1e-3)) return null;
    const keys = cloneKeys(old), k = old.filter(x => x.t < t).length - 1, flat = () => [0, 100 / 3];
    const near = keys[Math.max(0, k)], fresh = Object.assign(cloneKeys([near])[0], { t, dup: true, mark: true, ins: true, ei: near.ei.map(flat), eo: near.eo.map(flat) });
    const zero = v => v.map(() => 0);
    if (kind === 's') { fresh.sp = true; fresh.si = zero(near.v); fresh.so = zero(near.v); }
    if (k < 0 || k === n - 1) { // beyond the ends: hold the end value, and make sure the end key does not lead away from it
      const first = k < 0, list = first ? near.ei : near.eo; list.forEach((_, d) => { list[d] = flat(); });
      if (kind === 's') { near.sp = true; near[first ? 'si' : 'so'] = zero(near.v); if (first) near.so = near.so || zero(near.v); else near.si = near.si || zero(near.v); }
      const type = first ? near.it : near.ot; fresh.it = type === 'H' ? 'L' : type; fresh.ot = type;
    } else if (old[k].ot === 'H') { fresh.it = 'L'; fresh.ot = 'H'; }
    else {
      const a = keys[k], b = keys[k + 1], straight = old[k].ot === 'L' && old[k + 1].it !== 'B', dt0 = t - a.t, dt1 = b.t - t;
      fresh.it = fresh.ot = straight ? 'L' : 'B';
      if (!straight) { a.ot = 'B'; if (b.it !== 'H') b.it = 'B'; }
      a.eo.forEach((_, d) => {
        const w = view({ dims: [d], kind }, old), z = w.bezier(k), P = [[z[0], z[1]], [z[2], z[3]], [z[4], z[5]], [z[6], z[7]]];
        let lo = 0, hi = 1; for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (cubic(z[0], z[2], z[4], z[6], m) < t) lo = m; else hi = m; }
        const c = cut(P, (lo + hi) / 2), sp = (p, q) => Math.abs(q[0] - p[0]) > 1e-9 ? (q[1] - p[1]) / (q[0] - p[0]) : 0;
        if (!straight) {
          a.eo[d] = [sp(P[0], c.ab), clampInf((c.ab[0] - a.t) / dt0 * 100)]; fresh.ei[d] = [sp(c.l, c.m), clampInf((t - c.l[0]) / dt0 * 100)];
          fresh.eo[d] = [sp(c.m, c.r), clampInf((c.r[0] - t) / dt1 * 100)]; b.ei[d] = [sp(c.cd, P[3]), clampInf((b.t - c.cd[0]) / dt1 * 100)];
        }
        if (kind !== 's') { fresh.v[d] = c.m[1]; return; }
        // Joined Position: also find the spot on the motion path and split the path there
        const so = old[k].so || zero(a.v), si = old[k + 1].si || zero(b.v), want = c.m[1] - w.val(k);
        const Q = [a.v, a.v.map((x, i) => x + so[i]), b.v.map((x, i) => x + si[i]), b.v], pt = u => a.v.map((_, i) => cubic(Q[0][i], Q[1][i], Q[2][i], Q[3][i], u));
        const total = w.val(k + 1) - w.val(k), line = so.concat(si).every(x => Math.abs(x) < 1e-9);
        if (line) { fresh.v = mix(a.v, b.v, total ? want / total : 0); return; }
        const N = 1000; let len = 0, prev = Q[0], u = 1;
        for (let j = 1; j <= N; j++) { const q = pt(j / N), l = Math.hypot(...q.map((x, i) => x - prev[i])); if (len + l >= want) { u = (j - 1 + (l ? (want - len) / l : 0)) / N; break; } len += l; prev = q; }
        const s = cut(Q, u), from = (p, q) => p.map((x, i) => x - q[i]);
        fresh.v = s.m; fresh.si = from(s.l, s.m); fresh.so = from(s.r, s.m); a.so = from(s.ab, a.v); b.si = from(s.cd, b.v);
        a.si = a.si || zero(a.v); b.so = b.so || zero(b.v); a.sp = b.sp = true;
      });
    }
    keys.splice(k + 1, 0, fresh);
    return new Map([[curve.uid, keys]]);
  }

  // ---------- copy and paste ----------
  const propKey = prop => prop.chain.map(x => x[0]).join('/') + '|' + prop.chain.map(x => x[1]).join('/');
  function copy(sel) {
    sel = easable(sel); if (!sel.size) return null;
    const items = [];
    sel.forEach((ks, c) => {
      const w = view(c, c.prop.keys);
      items.push({ layer: c.layer, key: propKey(c.prop), chain: c.prop.chain, dims: c.dims, kind: c.kind, keys: ks.map(k => {
        const side = s => { // easing is stored relative to the move, so it keeps its shape on any other move
          if (!w.has(k, s)) return null;
          const e = w.ease(k, s), g = w.seg(k, s);
          return { type: e.type, i: e.i, r: isFlat(g.dv) || e.type === 'H' ? 0 : e.s * g.dt / g.dv };
        };
        const key = c.prop.keys[k];
        return { t: key.t, v: key.v ? key.v.slice() : null, si: key.si, so: key.so, i: side('i'), o: side('o') };
      }) });
    });
    return { items, layers: [...new Set(items.map(x => x.layer))], t0: Math.min(...items.map(x => x.keys[0].t)) };
  }
  // With several source layers, the first target layer gets the first source layer, and so on
  const sourceFor = (clip, targets, layer) => clip.layers.includes(layer) && targets.every(t => clip.layers.includes(t)) ? layer : clip.layers[targets.indexOf(layer) % clip.layers.length];

  function pasteValues(clip, sel, relative) {
    sel = graphable(sel); if (!sel.size) return null;
    const targets = [...new Set([...sel.keys()].map(c => c.layer))]; let hits = 0;
    const res = edit(sel, out => sel.forEach((ks, c) => {
      const from = sourceFor(clip, targets, c.layer), items = clip.items.filter(x => x.layer === from && x.kind !== 't' && x.key === propKey(c.prop));
      c.prop.keys[0].v.forEach((_, d) => {
        if (c.kind === 'n' && !c.dims.includes(d)) return;
        const it = items.find(x => x.kind === 's' || x.dims.includes(d)); if (!it) return; hits++;
        const add = relative ? c.prop.keys[ks[0]].v[d] - it.keys[0].v[d] : 0;
        ks.forEach((k, n) => { out.get(c.uid)[k].v[d] = limit(c.prop, it.keys[n % it.keys.length].v[d] + add); });
      });
    }));
    return hits ? res : null;
  }
  function pasteEasing(clip, sel) {
    sel = easable(sel);
    const targets = [...new Set([...sel.keys()].map(c => c.layer))]; let n = 0;
    return edit(sel, out => {
      const jobs = [];
      sel.forEach((ks, c) => {
        const from = sourceFor(clip, targets, c.layer), it = clip.items.find(x => x.layer === from && x.key === propKey(c.prop) && x.dims[0] === c.dims[0]) || clip.items[n % clip.items.length]; n++;
        const K = it.keys, L = K.length;
        ks.forEach((k, j) => {
          const src = K[j % L];
          // A missing side wraps round, so easing copied from two keys repeats on every pair
          jobs.push({ c, k, i: src.i || (j ? K[L - 1].i : null), o: src.o || (j < ks.length - 1 ? K[0].o : null) });
        });
      });
      jobs.forEach(({ c, k }) => storeLook(c, out.get(c.uid)[k], k));
      jobs.forEach(({ c, k, i, o }) => { const key = out.get(c.uid)[k]; if (i && i.type !== 'H') key.it = i.type; if (o) key.ot = o.type; });
      jobs.forEach(({ c, k, i, o }) => {
        const base = view(c, c.prop.keys), w = view(c, out.get(c.uid));
        [['i', i], ['o', o]].forEach(([s, e]) => { if (e && e.type === 'B' && base.has(k, s)) { const g = base.seg(k, s); w.setEase(k, s, e.r * g.dv / g.dt, e.i); } });
      });
    });
  }
  // What to create on each layer when no keyframes are selected
  function pasteNew(clip, layers) {
    return layers.map(layer => {
      const from = sourceFor(clip, layers, layer);
      return { layer, items: clip.items.filter(x => x.layer === from && x.kind !== 't').map(x => ({ chain: x.chain, dims: x.kind === 's' ? null : x.dims, keys: x.keys.map(k => ({ dt: k.t - clip.t0, v: k.v, si: k.si || null, so: k.so || null })) })) };
    });
  }

  // ---------- flipping ----------
  function flipTime(sel) { // plays the selected keyframes backwards, within the same stretch of time
    let a = Infinity, b = -Infinity; sel.forEach((ks, c) => ks.forEach(k => { const t = c.prop.keys[k].t; a = Math.min(a, t); b = Math.max(b, t); }));
    if (b - a < 1e-6) return null;
    return edit(sel, out => {
      const done = new Set();
      sel.forEach((ks, c) => ks.forEach(k => {
        const tag = c.uid + '#' + k; if (done.has(tag)) return; done.add(tag);
        const old = c.prop.keys, was = old[k], key = out.get(c.uid)[k];
        key.ot = k > 0 && old[k - 1].ot === 'H' ? 'H' : was.it === 'H' ? 'L' : was.it; key.it = was.ot === 'H' ? 'L' : was.ot;
        if (!was.ei) return;
        const back = c.kind === 'n' ? -1 : 1; // backwards in time means the opposite speed, but distance along a path only ever grows
        key.ei = was.eo.map(e => [back * e[0], e[1]]); key.eo = was.ei.map(e => [back * e[0], e[1]]);
        if (c.kind === 's') { const zero = was.v.map(() => 0); key.si = was.so || zero; key.so = was.si || zero; key.sp = true; }
      }));
      retime(out, sel, t => a + b - t);
    });
  }
  /* The transform box: stretches the selected keyframes and their handles as one shape. sx and sy are factors, negative ones flip.
     at: the time that stays where it is; level(curve): the value that stays. Two keyframes never end up on the same frame. */
  function scaleKeys(sel, sx, sy, at, level, fd, start) {
    const times = new Map(); sel.forEach((ks, c) => { if (!times.has(c.uid)) times.set(c.uid, new Set()); ks.forEach(k => times.get(c.uid).add(k)); });
    let lo = Infinity, hi = -Infinity, gap = Infinity, clipped = false;
    sel.forEach((_, c) => { const ts = [...times.get(c.uid)].map(k => c.prop.keys[k].t).sort((a, b) => a - b); lo = Math.min(lo, ts[0]); hi = Math.max(hi, ts[ts.length - 1]); for (let i = 1; i < ts.length; i++) gap = Math.min(gap, ts[i] - ts[i - 1]); });
    const least = isFinite(gap) ? Math.min(1, fd / gap + 1e-7) : 1; if (Math.abs(sx) < least) sx = sx < 0 ? -least : least;
    if (hi - lo < 1e-6 || Math.abs(sx - 1) < 1e-9) sx = 1;
    const place = t => sx === 1 ? t : Math.round((at + (t - at) * sx + start) / fd) * fd - start, real = sx === 1 ? 1 : (place(hi) - place(lo)) / (hi - lo), back = real < 0;
    const keys = edit(sel, out => {
      const done = new Set();
      sel.forEach((ks, c) => {
        if (c.kind === 'n' && sy !== 1) { const hold = level(c); ks.forEach(k => c.dims.forEach(d => {
          const key = out.get(c.uid)[k], v = hold + (key.v[d] - hold) * sy; key.v[d] = limit(c.prop, v); if (Math.abs(key.v[d] - v) > 1e-6) clipped = true;
          key.ei[d] = [key.ei[d][0] * sy, key.ei[d][1]]; key.eo[d] = [key.eo[d][0] * sy, key.eo[d][1]];
        })); }
        if (sx === 1 || done.has(c.uid)) return;
        done.add(c.uid); const old = c.prop.keys;
        times.get(c.uid).forEach(k => {
          const was = old[k], key = out.get(c.uid)[k], ei = key.ei, eo = key.eo;
          if (back) {
            key.ot = k > 0 && old[k - 1].ot === 'H' ? 'H' : was.it === 'H' ? 'L' : was.it; key.it = was.ot === 'H' ? 'L' : was.ot;
            if (c.kind === 's') { const zero = was.v.map(() => 0); key.si = was.so || zero; key.so = was.si || zero; key.sp = true; }
          }
          if (ei) { key.ei = back ? eo : ei; key.eo = back ? ei : eo; }
        });
        // Dimensions of the same property share their times, so all of them get their speeds adjusted here
      });
      if (sx === 1) return;
      const q = u => u === 'n' ? real : Math.abs(real), kinds = new Map(); sel.forEach((_, c) => kinds.set(c.uid, c)); // travel along a path never runs backwards
      retime(out, sel, place);
      kinds.forEach((c, uid) => { const old = c.prop.keys, now = out.get(uid), mine = times.get(uid);
        now.forEach((key, n) => { if (!key.ei || !mine.has(key.o)) return; ['i', 'o'].forEach(side => {
          const from = (side === 'o') !== back ? 1 : -1, a = old[key.o + from], b = now[n + (side === 'o' ? 1 : -1)], list = side === 'o' ? key.eo : key.ei;
          // A handle keeps its share of the new length, also when the keyframe next to it stayed behind
          const f = a && b ? Math.abs(a.t - old[key.o].t) * Math.abs(real) / Math.abs(b.t - key.t) : 1;
          list.forEach((e, d) => { if (e) list[d] = [e[0] / q(c.kind), clampInf(Math.abs(f - 1) < 1e-9 ? e[1] : e[1] * f)]; });
        }); });
      });
    }, true);
    return { keys, sx: real, sy, clipped };
  }
  function flipValues(sel, pivot) { // turns the selected keyframes upside down around their middle, lowest or highest value
    let clipped = false; sel = new Map([...sel].filter(([c]) => c.kind === 'n')); if (!sel.size) return null;
    const res = edit(sel, out => sel.forEach((ks, c) => c.dims.forEach(d => {
      const vs = ks.map(k => c.prop.keys[k].v[d]), lo = Math.min(...vs), hi = Math.max(...vs), p = pivot === 'low' ? lo : pivot === 'high' ? hi : (lo + hi) / 2;
      ks.forEach(k => {
        const key = out.get(c.uid)[k], v = 2 * p - key.v[d]; key.v[d] = limit(c.prop, v); if (Math.abs(key.v[d] - v) > 1e-6) clipped = true;
        key.ei[d][0] *= -1; key.eo[d][0] *= -1;
      });
    })));
    res.clipped = clipped; return res;
  }

  function dragKeys(sel, grab, dT, dV, same) {
    const ref = reference(grab, sel.get(grab)), frac = same || isFlat(ref) ? null : dV / ref;
    return edit(sel, out => {
      sel.forEach((ks, c) => {
        if (c.kind !== 'n' || grab.kind !== 'n') return;
        const r = reference(c, ks), move = c === grab || frac === null || isFlat(r) ? dV : frac * r, keys = out.get(c.uid);
        ks.forEach(k => c.dims.forEach(d => { keys[k].v[d] = limit(c.prop, c.prop.keys[k].v[d] + move); }));
      });
      if (dT) retime(out, sel, t => t + dT);
    }, true);
  }

  // X, Y and Z share one key type. Before changing it, store how every dimension looks now, so the others keep their shape
  function storeLook(c, key, k) {
    if (key.it === 'B' && key.ot === 'B') return;
    key.ei.forEach((_, d) => {
      const v = view({ dims: [d], kind: c.kind }, c.prop.keys);
      [['i', 'ei'], ['o', 'eo']].forEach(([side, list]) => { if (v.has(k, side)) { const e = v.ease(k, side); key[list][d] = e.type === 'H' ? [0, 100 / 3] : [e.s, e.i]; } });
    });
  }
  const graphable = sel => new Map([...sel].filter(([c]) => c.kind !== 't'));
  const easable = sel => new Map([...sel].filter(([c]) => c.kind !== 't' || c.prop.keys.every(k => k.ei))); // text can only hold
  function setType(sel, type) {
    sel = easable(sel);
    return edit(sel, out => {
      const each = fn => sel.forEach((ks, c) => { const base = view(c, c.prop.keys), keys = out.get(c.uid); ks.forEach(k => fn(c, base, keys, k)); });
      if (type === 'linear') return each((c, base, keys, k) => { keys[k].it = 'L'; keys[k].ot = 'L'; });
      if (type === 'step') return each((c, base, keys, k) => { keys[k].ot = 'H'; });
      each((c, base, keys, k) => storeLook(c, keys[k], k));
      each((c, base, keys, k) => { keys[k].it = 'B'; keys[k].ot = 'B'; });
      if (type === 'flow') { // keeps moving through every keyframe; stops only at peaks
        const ends = [], put = (w, k, s) => { w.setEase(k, 'i', s, 100 / 3); w.setEase(k, 'o', s, 100 / 3); };
        each((c, base, keys, k) => {
          const w = view(c, keys), before = base.has(k, 'i') && base.keys[k - 1].ot !== 'H', after = base.has(k, 'o');
          if (!before || !after) { if (before || after) ends.push({ base, w, k, side: after ? 'o' : 'i' }); return put(w, k, 0); }
          const a = base.seg(k, 'i'), b = base.seg(k, 'o'), sa = a.dv / a.dt, sb = b.dv / b.dt;
          // Never so steep that the curve overshoots its keyframes
          put(w, k, sa * sb > 0 ? Math.sign(sa) * Math.min(Math.abs((a.dv + b.dv) / (a.dt + b.dt)), 3 * Math.abs(sa), 3 * Math.abs(sb)) : 0);
        });
        // The first and last keyframe of a movement carry on the bend that the neighbour starts; with no neighbour to follow, straight on
        ends.map(e => {
          const g = e.base.seg(e.k, e.side), d = g.dv / g.dt, next = e.k + (e.side === 'o' ? 1 : -1), pair = ends.some(x => x.w.keys === e.w.keys && x.k === next && x.side !== e.side);
          return [e, d && d * (pair ? 1 : clamp(1.5 - e.w.ease(next, e.side === 'o' ? 'i' : 'o').s / d / 2, .5, 2))]; // always at least half the average speed, so it never looks stopped;
        }).forEach(([e, s]) => put(e.w, e.k, s));
        return;
      }
      // Flat handles: every keyframe eases in to a stop and eases out again, like Easy Ease
      each((c, base, keys, k) => { const w = view(c, keys); w.setEase(k, 'i', 0, 100 / 3); w.setEase(k, 'o', 0, 100 / 3); });
    });
  }

  /* Number boxes. "12" and "-5" replace the number; "+3" (or "+=3") adds and "-=3" takes away.
     The boxes show a true minus sign (U+2212), so both kinds of minus are understood. */
  function parseEntry(text) {
    text = String(text).trim().replace(',', '.');
    let m = /^(\+=?|[-\u2212]=)\s*(\d+\.?\d*|\.\d+)$/.exec(text);
    if (m) return { rel: true, x: (m[1][0] === '+' ? 1 : -1) * parseFloat(m[2]) };
    m = /^=?\s*([+\-\u2212]?)\s*(\d*\.?\d+|\d+\.)$/.exec(text);
    return m ? { rel: false, x: (m[1] && m[1] !== '+' ? -1 : 1) * parseFloat(m[2]) } : null;
  }
  const FIELDS = ['keyTime', 'keyValue', 'leftTime', 'leftValue', 'rightTime', 'rightValue'];
  function readField(c, k, field, fd, start) {
    const w = view(c, c.prop.keys);
    if (field === 'keyTime') return (w.keys[k].t + (start || 0)) / fd;
    if (c.kind === 't' && (field === 'keyValue' || !c.prop.keys[k].ei)) return field === 'keyTime' ? (w.keys[k].t + (start || 0)) / fd : null;
    if (field === 'keyValue') return w.val(k);
    const side = field[0] === 'l' ? 'i' : 'o';
    if (!w.has(k, side) || w.ease(k, side).type !== 'B') return null;
    const o = w.offset(k, side);
    return /Time/.test(field) ? o.t / fd : o.v;
  }
  function setField(sel, field, entry, fd, start, broken) { // broken: the handle on the other side stays as it is
    const next = cur => entry.rel ? cur + entry.x : entry.x;
    return edit(sel, out => {
      if (field === 'keyTime') return retime(out, sel, t => next((t + (start || 0)) / fd) * fd - (start || 0));
      sel.forEach((ks, c) => {
        const base = view(c, c.prop.keys), w = view(c, out.get(c.uid));
        ks.forEach(k => {
          if (field === 'keyValue') {
            if (c.kind === 'n') c.dims.forEach(d => { w.keys[k].v[d] = limit(c.prop, next(c.prop.keys[k].v[d])); });
            return;
          }
          const cur = readField(c, k, field, fd, start); if (cur === null) return;
          const side = field[0] === 'l' ? 'i' : 'o', q = side === 'o' ? 1 : -1, g = base.seg(k, side), o = base.offset(k, side);
          const timeBox = /Time/.test(field), x = next(cur);
          const i = timeBox ? clampInf(q * x * fd / g.dt * 100) : base.ease(k, side).i;
          const s = q * (timeBox ? o.v : x) / (i / 100 * g.dt), other = side === 'o' ? 'i' : 'o';
          w.setEase(k, side, s, i);
          if (!broken && base.linked(k)) w.setEase(k, other, s, base.ease(k, other).i);
        });
      });
    }, field === 'keyTime' || field === 'keyValue');
  }
  /* Left and right handles become mirror images, halfway between the two. A side without a handle gets a copy of the other one.
     The first and last keyframe of a curve only have one: selected together, those become each other's mirror image. Null when nothing can be matched. */
  function equalHandles(sel) {
    let done = false; const single = [];
    const keys = edit(sel, out => {
      sel.forEach((ks, c) => { const lone = []; ks.forEach(k => {
        const base = view(c, c.prop.keys), w = view(c, out.get(c.uid)), sides = ['i', 'o'].filter(s => base.has(k, s) && base.ease(k, s).type === 'B'); if (!sides.length) return;
        const near = sides[0], far = near === 'i' ? 'o' : 'i';
        if (sides.length === 1 && !(base.has(k, far) && base.ease(k, far).type === 'L')) { lone.push({ c, k, side: near, w, base }); return; }
        let t, v; const l = base.seg(k, 'i').dt, r = base.seg(k, 'o').dt;
        if (sides.length === 2) { const a = base.offset(k, 'i'), b = base.offset(k, 'o'); t = (b.t - a.t) / 2; v = (b.v - a.v) / 2; }
        else {
          const o = base.offset(k, near), q = near === 'o' ? 1 : -1, key = w.keys[k]; t = q * o.t; v = q * o.v;
          if (c.kind === 'n') { const a = c.prop.keys[far === 'o' ? k : k - 1], b = c.prop.keys[far === 'o' ? k + 1 : k], list = far === 'o' ? key.eo : key.ei; list.forEach((_, d) => { list[d] = [(b.v[d] - a.v[d]) / (b.t - a.t), 100 / 6]; }); } // the other dimensions keep their straight line
          if (far === 'o') key.ot = 'B'; else key.it = 'B';
        }
        const fit = clamp(t, Math.max(l, r) / 1000, Math.min(l, r)); // a handle cannot reach past the next keyframe
        w.setEase(k, 'i', v / t, fit / l * 100); w.setEase(k, 'o', v / t, fit / r * 100); done = true;
      }); if (lone.length > 1) match(lone, true); else single.push(...lone); });
      if (single.length > 1) match(single, false); // on different curves only the length is shared, each keeps its own angle
    });
    function match(list, angle) {
      const at = list.map(x => { const o = x.base.offset(x.k, x.side), q = x.side === 'o' ? 1 : -1; return { t: q * o.t, v: q * o.v }; }), mean = f => at.reduce((s, o) => s + o[f], 0) / at.length;
      const room = list.map(x => x.base.seg(x.k, x.side).dt), t = mean('t'), v = mean('v'), fit = clamp(t, Math.max(...room) / 1000, Math.min(...room));
      list.forEach((x, n) => x.w.setEase(x.k, x.side, angle ? v / t : x.base.ease(x.k, x.side).s, fit / room[n] * 100)); done = true;
    }
    return done ? keys : null;
  }
  /* Like Align Tangents in Cinema 4D: on each curve with two neighbouring keyframes selected, the handles between them
     point along the straight line from one to the other. The outer handle follows unless the keyframe is broken. */
  function alignTangents(sel, broken) {
    let done = false;
    const keys = edit(sel, out => sel.forEach((ks, c) => {
      const [a, b] = ks.slice().sort((x, y) => x - y), base = view(c, c.prop.keys); if (ks.length !== 2 || b !== a + 1 || base.ease(a, 'o').type === 'H') return;
      const w = view(c, out.get(c.uid)), g = base.seg(a, 'o'), s = g.dv / g.dt;
      [[a, 'o', 'i'], [b, 'i', 'o']].forEach(([k, near, far]) => {
        if (base.ease(k, near).type !== 'B') return;
        w.setEase(k, near, s, base.ease(k, near).i); if (!broken && base.linked(k)) w.setEase(k, far, s, base.ease(k, far).i);
      });
      done = true;
    }));
    return done ? keys : null;
  }
  /* Time grid. level: 'frame', 'sixth' (of a second) or 'second'; f0..f1: frames in view; px: pixels per frame.
     Lines always sit on whole frames, and restart at every second. A grid too dense to see moves on to the next wider one.
     Returns lines as [frame, weight] with weight 0 frame, 1 sixth, 2 second, and the frames that get a number in the ruler. */
  function timeGrid(level, fps, f0, f1, px) {
    fps = Math.max(1, Math.round(fps));
    const steps = [0, 1, 3, 6, 12, 30, 60, 90, 180, 360, 1800, 3600, 21600].filter(m => !m || m >= 6 || m * fps / 6 >= 1); // in sixths of a second; 0 is every frame
    const span = m => m ? m * fps / 6 : 1, list = m => { const out = [], z = span(m); for (let n = Math.ceil((f0 - 1) / z); ; n++) { const f = m ? Math.round(n * z) : n; if (f > f1) return out; if (f >= f0) out.push(f); } };
    const pick = (from, room) => steps.find(m => m >= from && span(m) * px >= room && m !== 3) ?? steps[steps.length - 1];
    const step = pick({ frame: 0, sixth: 1, second: 6 }[level], 4), sixths = new Set(list(1));
    const number = steps.find(m => m >= step && span(m) * px >= 42) ?? steps[steps.length - 1];
    return { lines: list(step).map(f => [f, f % fps === 0 ? 2 : sixths.has(f) ? 1 : 0]), numbers: list(number) };
  }
  /* Filter for parameter names. Words may come in any order and may be cut short: "x pos" finds X Position.
     Commas mean "or": "rotation, scale" finds both. */
  const words = text => String(text).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const terms = text => String(text).split(',').map(t => words(t).join(' ')).filter(Boolean);
  const hasTerms = filter => terms(filter).length > 0;
  function nameMatches(name, filter) {
    const want = terms(filter), have = words(name);
    return !want.length || want.some(t => t.split(' ').every(w => have.some(h => h.startsWith(w))));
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
    const op = { layer, path: prop.path, name: prop.name, n: prop.keys.length, set: [], move: [], add: [], del: [] };
    const near = (a, b) => a.length === b.length && a.every((x, i) => Array.isArray(x) ? near(x, b[i]) : Math.abs(x - b[i]) < EPS);
    const kept = new Set(keys.filter(k => !k.dup).map(k => k.o));
    prop.keys.forEach((_, i) => { if (!kept.has(i)) op.del.push(i + 1); });
    const moved = keys.map(k => !!k.dup || Math.abs(k.t - prop.keys[k.o].t) > EPS);
    const shape = moved.some(Boolean) || op.del.length;
    keys.forEach((k, i) => {
      const old = prop.keys[k.o];
      if (moved[i] && !k.dup) op.move.push({ k: k.o + 1, t: k.t });
      if (!k.v) { // no number to write, only easing
        const next = moved[i] || moved[i - 1] || moved[i + 1] || op.del.length, angled = k.ei && ((k.it === 'B' && k.ei[0][0]) || (k.ot === 'B' && k.eo[0][0]));
        const rec = k.ei && (k.it !== old.it || k.ot !== old.ot || !near(k.ei, old.ei) || !near(k.eo, old.eo) || (next && angled)) ? { k: k.o + 1, it: k.it, ot: k.ot, ei: [side(0, 'i', i)], eo: [side(0, 'o', i)] } : null;
        if (k.dup) op.add.push({ k: k.o + 1, t: k.t, set: rec }); else if (rec) op.set.push(rec);
        return;
      }
      const dv = !near(k.v, old.v), de = k.it !== old.it || k.ot !== old.ot || !near(k.ei, old.ei) || !near(k.eo, old.eo);
      const beside = shape && (moved[i - 1] || moved[i + 1] || (i && keys[i - 1].o !== k.o - 1) || (i < keys.length - 1 && keys[i + 1].o !== k.o + 1));
      if (!dv && !de && !moved[i] && !beside && !k.sp) return;
      const full = d => ({ i: side(d, 'i', i), o: side(d, 'o', i) });
      const E = k.ei.map((_, d) => full(d));
      const rec = { k: k.o + 1, it: k.it, ot: k.ot, ei: E.map(e => e.i), eo: E.map(e => e.o) };
      if (dv) rec.v = k.v;
      if (k.sp) { rec.si = k.si; rec.so = k.so; rec.fresh = !!k.ins; }
      if (k.dup) op.add.push({ k: k.o + 1, t: k.t, set: rec }); else op.set.push(rec);
    });
    function side(d, s, i) {
      const e = view({ dims: [d], kind: prop.kind }, keys).ease(i, s);
      return [prop.kind !== 'n' ? Math.max(0, e.s) : e.s, clampInf(e.i)];
    }
    return op.set.length || op.move.length || op.add.length || op.del.length ? op : null;
  }

  root.Core = { clamp, view, buildCurves, valueAt, distances, dragHandles, dragKeys, duplicateKeys, splitKeys, insertKey, hasTerms, nameMatches, timeGrid, equalHandles, alignTangents, scaleKeys, breakdown, middleAt, isAuto, loopRound, loopedAt, endSpeed, flipTime, flipValues, separated, isPicked, copy, pasteValues, pasteEasing, pasteNew, setType, parseEntry, readField, setField, removeKeys, makeOp, FIELDS };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.Core;
})(typeof window !== 'undefined' ? window : globalThis);
