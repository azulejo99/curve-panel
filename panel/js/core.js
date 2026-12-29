// Pure curve maths. No After Effects and no screen code, so it can be tested and reused in UXP.
(function (root) {
  'use strict';
  const EPS = 1e-6, clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  const clampInf = i => clamp(i, 0.1, 100);
  /* Middle keyframes fit their handles to the keyframes around them. After Effects has no room for a note about that, so the lengths of the handles
     carry it: a tenth of a percent minus .0437, far too little to see. Changing such a handle in any other way takes the mark off. */
  const MARK = .0437, marked = i => Math.abs(i * 10 + MARK * 10 - Math.round(i * 10 + MARK * 10)) < 4e-3, mark = i => Math.floor(clamp(i, .2, 100) * 10 + 1e-6) / 10 - MARK, unmark = i => marked(i) ? i + MARK : i;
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
    function setEase(k, side, s, i, fitted) {
      i = fitted ? mark(i) : unmark(i);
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
  // Middle keyframes keep their handles fitted; follow: also when they are the ones being edited (moves, not changes of easing).
  function edit(sel, fn, follow) {
    const out = new Map(), touched = new Map();
    sel.forEach((ks, c) => {
      if (!out.has(c.uid)) out.set(c.uid, cloneKeys(c.prop.keys));
      touched.set(c.uid, c.prop);
    });
    fn(out); refit(sel, out, follow);
    return out;
  }
  function isFitted(w, k) { if (!w.has(k, 'i') || !w.has(k, 'o')) return false; const a = w.ease(k, 'i'), b = w.ease(k, 'o'); return a.type === 'B' && b.type === 'B' && marked(a.i) && marked(b.i) && w.linked(k); }
  /* The handles of a middle keyframe: both in one line, and of all angles and lengths the ones that give the smoothest curve through it, given the
     keyframes on both sides. Those stay as they are, except that a handle reaching (almost) all the way to this keyframe is shortened to ROOM: longer than that
     leaves no room to turn, and always gives a kink. Neither handle goes past the time or the value of the keyframe next to it, so the curve cannot either.
     Smooth means little bending, bending that changes gradually, and no sudden change of it at the keyframe itself, as seen on screen. */
  const WIDE = 1.4, STEEP = 8 / WIDE, SHORT = .02, ROOM = 85; // the whole move drawn this much wider than tall; the steepest line; the shortest handle at that angle, as a share of its side
  function fit(w, k) {
    [[k - 1, 'o'], [k + 1, 'i']].forEach(([n, s]) => { const e = w.ease(n, s); if (e.type === 'B' && e.i > ROOM + .05 && !isFitted(w, n)) w.setEase(n, s, e.s, ROOM); });
    const key = w.keys[k], L = w.seg(k, 'i'), R = w.seg(k, 'o'), T = (L.dt + R.dt) / WIDE, V = Math.max(Math.abs(L.dv + R.dv), Math.abs(L.dv), Math.abs(R.dv)) || 1, up = Math.sign(L.dv + R.dv) || 1;
    const tip = (n, s) => w.ease(n, s).type === 'H' ? { t: 0, v: 0 } : w.offset(n, s), a = tip(k - 1, 'o'), b = tip(k + 1, 'i');
    // Both halves seen from the middle keyframe, the left one turned round: where the next keyframe is, and the tip of its handle
    const l = { t: L.dt / T, v: up * L.dv / V, x: (L.dt - a.t) / T, y: up * (L.dv - a.v) / V }, r = { t: R.dt / T, v: up * R.dv / V, x: (R.dt + b.t) / T, y: up * (R.dv + b.v) / V };
    const N = 20, half = (q, m, h) => {
      const x1 = h, x2 = q.x - h, x3 = q.t - q.x, y1 = h * m, y2 = q.y - y1, y3 = q.v - q.y; let sum = 0, last = 0, ls = 0, at = 0;
      for (let n = 0; n <= N; n++) {
        const u = n / N, z = 1 - u, dx = 3 * (z * z * x1 + 2 * z * u * x2 + u * u * x3), dy = 3 * (z * z * y1 + 2 * z * u * y2 + u * u * y3), ex = 6 * (z * (x2 - x1) + u * (x3 - x2)), ey = 6 * (z * (y2 - y1) + u * (y3 - y2));
        const g = Math.sqrt(Math.max(1e-5, dx * dx + dy * dy)), c = (dx * ey - dy * ex) / (g * g * g); sum += c * c * g * (n && n < N ? 1 : .5) / N;
        if (n) sum += .02 * (c - last) * (c - last) / Math.max(1e-3, (g + ls) / 2 / N); else at = c; last = c; ls = g;
      }
      return { sum, at };
    };
    const inside = l.v > 1e-9 && r.v > 1e-9, most = (q, m) => m ? Math.min(q.t, q.v / m) : q.t, join = (A, B) => A.sum + B.sum + .3 * (A.at + B.at) * (A.at + B.at);
    const cost = x => { const m = inside ? Math.exp(x[0]) : 0; return join(half(l, m, most(l, m) * x[1]), half(r, m, most(r, m) * x[2])); };
    let best = [0, .5, .5], least = Infinity, low = 0, high = 0; const F = [.08, .2, .32, .44, .56, .68, .84, 1];
    if (inside) { high = Math.log(Math.min(STEEP, l.v / l.t / SHORT, r.v / r.t / SHORT)); low = Math.min(high, Math.log(Math.min(l.v / l.t, r.v / r.t) * .6)); } // level when the keyframe is a peak or level with a neighbour
    for (let n = 0, all = inside ? 24 : 0; n <= all; n++) {
      const e = low + (all ? n / all : 0) * (high - low), m = inside ? Math.exp(e) : 0, A = F.map(f => half(l, m, most(l, m) * f)), B = F.map(f => half(r, m, most(r, m) * f));
      A.forEach((x, i) => B.forEach((y, j) => { const c = join(x, y); if (c < least) { least = c; best = [e, F[i], F[j]]; } }));
    }
    for (let step = .1; step > 1e-3; step /= 2) for (let go = true, n = 0; go && n < 40; n++) { go = false;
      for (const d of inside ? [0, 1, 2] : [1, 2]) for (const s of [-step, step]) { const x = best.slice(); x[d] = d ? clamp(x[d] + s, .08, 1) : clamp(x[0] + s, low, high); const c = cost(x); if (c < least - 1e-9) { least = c; best = x; go = true; } } }
    const m = inside ? Math.exp(best[0]) : 0; key.it = key.ot = 'B';
    w.setEase(k, 'i', up * m * V / T, most(l, m) * best[1] / l.t * 100, true); w.setEase(k, 'o', up * m * V / T, most(r, m) * best[2] / r.t * 100, true);
  }
  function fitAll(w, list) { for (let n = 0; n < (list.length > 1 ? 4 : 1); n++) list.forEach(k => fit(w, k)); } // two of them next to each other depend on one another
  function refit(sel, out, follow) {
    const mine = new Map(), props = new Map(); sel.forEach((ks, c) => { props.set(c.uid, c); if (!mine.has(c.uid)) mine.set(c.uid, new Set()); ks.forEach(k => mine.get(c.uid).add(k)); });
    props.forEach((c, uid) => { if (c.kind === 't') return; const old = c.prop.keys, now = out.get(uid);
      (c.kind === 's' ? [0] : old[0] ? old[0].v.map((_, d) => d) : []).forEach(d => {
        const was = view({ dims: [d], kind: c.kind }, old), list = []; now.forEach((key, k) => { if (!key.ins && (follow || !mine.get(uid).has(key.o)) && k && k < now.length - 1 && key.it === 'B' && key.ot === 'B' && isFitted(was, key.o)) list.push(k); });
        if (list.length) fitAll(view({ dims: [d], kind: c.kind }, now), list);
      });
    });
  }
  /* The middle keyframe button. Two selected neighbours get a new keyframe halfway between them, on the curve, which keeps its shape
     around them: their handles only get shorter along with the stretch they belong to.
     Otherwise the selected keyframes that have one on both sides get their handles fitted. */
  function middle(sel, fd, start) {
    const pairs = [], inner = new Map();
    sel.forEach((sorted, c) => { if (c.kind === 't') return; const ks = sorted.slice().sort((a, b) => a - b);
      if (ks.length === 2 && ks[1] === ks[0] + 1) { if (c.prop.keys[ks[0]].ot !== 'H') pairs.push([c, ks[0]]); return; } const mid = ks.filter(k => k > 0 && k < c.prop.keys.length - 1); if (mid.length) inner.set(c, mid); });
    if (!pairs.length) return !inner.size ? null : { added: false, keys: edit(inner, out => {
      inner.forEach((ks, c) => ks.forEach(k => storeLook(c, out.get(c.uid)[k], k)));
      inner.forEach((ks, c) => fitAll(view(c, out.get(c.uid)), ks));
    }) };
    const out = new Map(), jobs = new Map(); pairs.forEach(([c, a]) => { if (!jobs.has(c.uid)) jobs.set(c.uid, []); jobs.get(c.uid).push({ c, a }); });
    jobs.forEach((list, uid) => {
      const prop = list[0].c.prop, old = prop.keys; let keys = cloneKeys(old);
      [...new Set(list.map(j => j.a))].sort((a, b) => b - a).forEach(a => { // from the back, so the numbers before it stay right
        const t0 = old[a].t, t1 = old[a + 1].t, t = Math.round(((t0 + t1) / 2 + start) / fd) * fd - start; if (t - t0 < fd * .5 || t1 - t < fd * .5) return;
        const r = insertKey(Object.assign({}, list[0].c, { prop: Object.assign({}, prop, { keys }) }), t); if (!r) return; keys = r.get(uid); keys[a + 1].o = a;
      });
      const spot = new Map(); keys.forEach((k, i) => { if (!k.ins) spot.set(k.o, i); }); let done = false;
      list.forEach(({ c, a }) => {
        const k = spot.get(a) + 1; if (!keys[k].ins) return; done = true; const w = view(c, keys), was = view(c, old);
        fit(w, k);
        [[k - 1, a], [k + 1, a + 1]].forEach(([n, o]) => { if (isFitted(was, o)) fit(w, n); });
      });
      if (done) out.set(uid, keys);
    });
    return { added: true, keys: out };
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
      const more = (k, s) => same ? dInf * gs.dt / base.seg(k, s).dt : dInf; // the same share of the gap, or with "same" the same time
      const inf = (k, s) => clampInf(base.ease(k, s).i + (mode === 'angle' ? 0 : more(k, s)));
      const slope = (k, s, sign) => { // new speed of one handle after its share of the drag; sign -1 mirrors it
        const g = base.seg(k, s), move = sign * (frac === null || isFlat(g.dv) ? dV : frac * g.dv);
        return (s === 'o' ? 1 : -1) * (base.offset(k, s).v + move) / (inf(k, s) / 100 * g.dt);
      };
      ks.forEach(k => {
        const near = bez(k, side), far = !single && bez(k, other) && ks.some(x => (k - x) * step > 0), pair = near && !single && bez(k, other);
        if (mode === 'length') {
          if (near) { const e = base.ease(k, side); w.setEase(k, side, e.s, e.i + more(k, side)); }
          if ((pair && base.linked(k)) || far) { const e = base.ease(k, other); w.setEase(k, other, e.s, e.i + more(k, other)); }
          return;
        }
        const s = near ? slope(k, side, 1) : 0;
        if (near) w.setEase(k, side, s, inf(k, side));
        // A smooth key stays smooth, except at a peak where each side follows its own direction
        const peak = pair && base.seg(k, 'i').dv * base.seg(k, 'o').dv < 0 && !(c === grab.curve && k === grab.k);
        if (pair && base.linked(k) && !(far && peak)) { const e = base.ease(k, other); w.setEase(k, other, s, far ? inf(k, other) : e.i); }
        else if (far) w.setEase(k, other, slope(k, other, -1), inf(k, other));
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
    if (isFitted(w, k) && !isFlat(w.val(k + 1) - w.val(k - 1))) return w.val(k + 1) - w.val(k - 1); // in between: a share of the whole move, so several curves keep the same shape
    if (w.has(k, 'i') && !isFlat(w.seg(k, 'i').dv)) return w.seg(k, 'i').dv;
    return w.has(k, 'o') ? w.seg(k, 'o').dv : 0;
  }
  const limit = (prop, v) => clamp(v, prop.lo === null || prop.lo === undefined ? -Infinity : prop.lo, prop.hi === null || prop.hi === undefined ? Infinity : prop.hi);

  function retime(out, sel, newTime, stays) { // moves keys, replaces any unselected key they land on, keeps order. stays: per curve the time of the key to keep when several meet
    const picked = new Map();
    sel.forEach((ks, c) => { if (!picked.has(c.uid)) picked.set(c.uid, new Set()); ks.forEach(k => picked.get(c.uid).add(k)); });
    picked.forEach((set, uid) => {
      let keys = out.get(uid);
      const first = stays && stays.has(uid) ? keys.find(k => Math.abs(k.t - stays.get(uid)) < 1e-6) : null; set.forEach(k => { keys[k].t = newTime(keys[k].t, uid); });
      const taken = [];
      const mine = keys.filter((x, i) => set.has(i)).sort((a, b) => (b === first) - (a === first)).filter(x => { if (taken.some(t => Math.abs(t - x.t) < 1e-5)) return false; taken.push(x.t); return true; });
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
        return { t: key.t, v: key.v ? key.v.slice() : null, si: key.si, so: key.so, i: side('i'), o: side('o'), look: key.ei && key.eo ? { it: key.it, ot: key.ot, ei: key.ei.map(e => e.slice()), eo: key.eo.map(e => e.slice()) } : null };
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
    return hits ? res : pasteAcross(clip, sel, relative);
  }
  /* Values onto other parameters than they came from: the plain numbers, 180 degrees become 180 pixels. Single numbers go one by one:
     the first copied one onto the first selected one and so on, starting again when there are more to fill. One number fills X and Y together. */
  function pasteAcross(clip, sel, relative) {
    const targets = [...new Set([...sel.keys()].map(c => c.layer))], turn = {}; let hits = 0;
    const res = edit(sel, out => sel.forEach((ks, c) => {
      const from = sourceFor(clip, targets, c.layer), lines = clip.items.filter(x => x.layer === from && x.kind !== 't').flatMap(x => (x.kind === 's' ? x.keys[0].v.map((_, d) => d) : x.dims).map(d => x.keys.map(k => k.v[d]))); if (!lines.length) return;
      const first = turn[c.layer] || 0, dims = (c.kind === 's' ? c.prop.keys[0].v.map((_, d) => d) : c.dims).filter(d => c.kind !== 's' || d < 2 || lines.length > 2); if (lines.length > 1) turn[c.layer] = first + dims.length;
      dims.forEach((d, j) => { const l = lines[(first + j) % lines.length], add = relative ? c.prop.keys[ks[0]].v[d] - l[0] : 0; hits++; ks.forEach((k, n) => { out.get(c.uid)[k].v[d] = limit(c.prop, l[n % l.length] + add); }); });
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
  /* Presets: the shape of a stretch of one curve, free of its size. p and q: where a keyframe lies between the first (0) and the last (1) one, in time and value.
     m: the slope of a handle, where 1 is a straight line from the first to the last keyframe; i: its length as After Effects counts it. */
  function presetFrom(sel) {
    const [c, picks] = [...easable(sel)].filter(([, ks]) => ks.length > 1)[0] || []; if (!c) return null;
    const ks = picks.slice().sort((a, b) => a - b), w = view(c, c.prop.keys), a = ks[0], b = ks[ks.length - 1], T = w.keys[b].t - w.keys[a].t, V = w.val(b) - w.val(a);
    if (b - a !== ks.length - 1) return { gap: true }; // something in between is not selected
    if (isFlat(V)) return { flat: true };
    const side = (k, s) => { const e = w.ease(k, s), g = w.seg(k, s); return { type: e.type, i: unmark(e.i), m: (e.type === 'L' ? g.dv / g.dt : e.type === 'H' ? 0 : e.s) * T / V }; };
    return { keys: ks.map(k => ({ p: (w.keys[k].t - w.keys[a].t) / T, q: (w.val(k) - w.val(a)) / V, i: k > a ? side(k, 'i') : null, o: k < b ? side(k, 'o') : null })) };
  }
  const goodPreset = x => !!x && typeof x.name === 'string' && Array.isArray(x.keys) && x.keys.length > 1 && x.keys.every((k, n) => k && isFinite(k.p) && isFinite(k.q) && [[k.i, n > 0], [k.o, n < x.keys.length - 1]].every(([e, need]) => !need || (e && 'BLH'.includes(e.type) && isFinite(e.i) && isFinite(e.m))));
  /* Two keyframes: the easing goes on every pair of neighbours among the selected ones. More than two: the whole shape goes between the first and the last selected
     keyframe of each curve, with new keyframes in between; selected ones that lie there now make room, so one preset can be tried after another.
     A keyframe selected without a neighbour gets the easing on both of its own handles: the end of the preset on the left, the start on the right. With keyframes
     in between, a single one stands for the move from there to the next one, or the last keyframe for the move that ends there. */
  function applyPreset(preset, sel, fd, start) {
    sel = new Map([...easable(sel)].map(([c, ks]) => [c, preset.keys.length === 2 || ks.length !== 1 || c.prop.keys.length < 2 ? ks : ks[0] < c.prop.keys.length - 1 ? [ks[0], ks[0] + 1] : [ks[0] - 1, ks[0]]])); const P = preset.keys, out = new Map(), chosen = new Map(), res = { keys: out, picked: new Map(), clipped: false, timing: 0, blocked: 0, short: 0, done: 0 }, jobs = [], groups = new Map();
    sel.forEach((ks, c) => { if (!groups.has(c.uid)) groups.set(c.uid, []); groups.get(c.uid).push([c, ks.slice().sort((a, b) => a - b)]); });
    groups.forEach((list, uid) => {
      const old = list[0][0].prop.keys, base = list[0][0]; let keys = cloneKeys(old);
      if (P.length === 2) {
        out.set(uid, keys);
        list.forEach(([c, ks]) => { ks.forEach((k, n) => { if (n && ks[n - 1] === k - 1) jobs.push({ c, uid, at: [k - 1, k] }); else if (ks[n + 1] !== k + 1 && old.length > 1) jobs.push({ c, uid, at: [k], lone: true }); }); chosen.set(c.id, ks.map(k => old[k].t)); });
        return;
      }
      const all = [...new Set([].concat(...list.map(x => x[1])))].sort((a, b) => a - b), a = all[0], b = all[all.length - 1]; if (a === b) return;
      if (base.kind !== 'n') { res.timing++; return; }
      if (b - a !== all.length - 1) { res.blocked++; return; }
      const t0 = old[a].t, T = old[b].t - t0, ts = P.slice(1, -1).map(k => Math.round((t0 + k.p * T + start) / fd) * fd - start), row = [t0, ...ts, old[b].t];
      if (row.some((t, n) => n && t - row[n - 1] < fd * .5)) { res.short++; return; }
      // First out with the old ones in between, then the new ones on the curve that is left, so directions that are not selected keep going smoothly
      keys = keys.filter((_, n) => n <= a || n >= b);
      ts.forEach(t => { const made = insertKey(Object.assign({}, base, { prop: Object.assign({}, base.prop, { keys }) }), t).get(uid); keys = made; });
      out.set(uid, keys); list.forEach(([c]) => { jobs.push({ c, uid, at: P.map((_, n) => a + n), values: true }); chosen.set(c.id, row); });
    });
    const straight = c => groups.get(c.uid).length >= (c.prop.keys[0].v || [0]).length || c.dims.length >= (c.prop.keys[0].v || [0]).length; // no other direction shares these keyframes
    jobs.forEach(({ c, uid, at }) => at.forEach(k => { const key = out.get(uid)[k]; if (!key.dup) storeLook(c, key, key.o); }));
    jobs.forEach(({ c, uid, at, values, lone }) => {
      const keys = out.get(uid), w = view(c, keys); res.done++;
      const put = (k, s, e, slope) => {
        const type = s === 'i' ? 'it' : 'ot'; keys[k][type] = e.type === 'H' ? (s === 'o' ? 'H' : 'L') : e.type === 'L' && straight(c) ? 'L' : 'B';
        if (keys[k][type] === 'B') w.setEase(k, s, e.m * slope, e.type === 'L' ? 100 / 3 : e.i);
      };
      if (lone) { [['i', P[1].i], ['o', P[0].o]].forEach(([s, e]) => { if (w.has(at[0], s)) { const g = w.seg(at[0], s); put(at[0], s, e, g.dv / g.dt); } }); return; }
      const a = at[0], b = at[at.length - 1], v0 = w.val(a), V = w.val(b) - v0, T = keys[b].t - keys[a].t;
      if (values) at.slice(1, -1).forEach((k, n) => c.dims.forEach(d => { const v = v0 + P[n + 1].q * V; keys[k].v[d] = limit(c.prop, v); if (Math.abs(keys[k].v[d] - v) > 1e-6) res.clipped = true; }));
      at.forEach((k, n) => { if (n) put(k, 'i', P[n].i, V / T); if (n < at.length - 1) put(k, 'o', P[n].o, V / T); });
    });
    res.picked = chosen; return res;
  }
  // What to create on each layer when no keyframes are selected
  function pasteNew(clip, layers, eased) { // eased: with the easing they had
    return layers.map(layer => {
      const from = sourceFor(clip, layers, layer);
      return { layer, items: clip.items.filter(x => x.layer === from && x.kind !== 't').map(x => ({ chain: x.chain, dims: x.kind === 's' ? null : x.dims, keys: x.keys.map(k => ({ dt: k.t - clip.t0, v: k.v, si: k.si || null, so: k.so || null, look: eased && k.look || null })) })) };
    });
  }

  // The keyframes that were copied, if all of them are still there as they were: Map(curve -> numbers), else null
  function stillThere(clip, curves) {
    const sel = new Map();
    for (const it of clip.items) {
      const c = curves.find(c => c.layer === it.layer && c.kind === it.kind && propKey(c.prop) === it.key && c.dims.join() === it.dims.join()); if (!c) return null;
      const ks = it.keys.map(q => c.prop.keys.findIndex(k => Math.abs(k.t - q.t) < 5e-4 && (!q.v || c.kind === 's' || c.dims.every(d => Math.abs(k.v[d] - q.v[d]) < 1e-6)) && (!q.look || k.it === q.look.it && k.ot === q.look.ot && JSON.stringify([k.ei, k.eo]) === JSON.stringify([q.look.ei, q.look.eo])) && (c.kind !== 's' || k.v.every((x, d) => Math.abs(x - q.v[d]) < 1e-6))));
      if (ks.includes(-1)) return null; sel.set(c, ks);
    }
    return sel;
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
     at: the time that stays where it is; level(curve): the value that stays. Squeezed all the way, the keyframes of different curves meet on one frame;
     those of the same curve become one there (merged: how many are gone): the one closest to the side being pulled (side: 1 right, -1 left). Just before that they sit on frames next to each other. */
  function scaleKeys(sel, sx, sy, at, level, fd, start, side) {
    const times = new Map(); sel.forEach((ks, c) => { if (!times.has(c.uid)) times.set(c.uid, new Set()); ks.forEach(k => times.get(c.uid).add(k)); });
    let lo = Infinity, hi = -Infinity, clipped = false, merged = 0; const flat = Math.abs(sx) < 1e-9, stays = new Map(), frame = t => Math.round((t + start) / fd), spots = new Map(), size = new Map(); let a1 = Infinity, b1 = -Infinity;
    sel.forEach((_, c) => times.get(c.uid).forEach(k => { const t = c.prop.keys[k].t; lo = Math.min(lo, t); hi = Math.max(hi, t); }));
    if (hi - lo < 1e-6 || Math.abs(sx - 1) < 1e-9) sx = 1; if (Math.abs(sx) < 1e-6) sx = 1e-6; const back = sx < 0;
    if (sx !== 1) sel.forEach((_, c) => {
      if (spots.has(c.uid)) return; const to = new Map(), l = [...times.get(c.uid)].map(k => c.prop.keys[k].t).sort((a, b) => back ? b - a : a - b), f = l.map(t => frame(at + (t - at) * sx)); spots.set(c.uid, to);
      let mid = 0, pushed = false; l.forEach((t, i) => { if (Math.abs(t - at) < Math.abs(l[mid] - at)) mid = i; }); // the one closest to the still point keeps its place, the others make room
      if (flat && l.length > 1) { merged += l.length - 1; const end = l.length - 1, last = side ? side > 0 : Math.abs(l[end] - at) >= Math.abs(l[0] - at); stays.set(c.uid, l[last ? end : 0]); size.set(c.uid, 1); } else {
      for (let i = mid + 1; i < f.length; i++) if (f[i] <= f[i - 1]) { f[i] = f[i - 1] + 1; pushed = true; }
      for (let i = mid - 1; i >= 0; i--) if (f[i] >= f[i + 1]) { f[i] = f[i + 1] - 1; pushed = true; }
      }
      l.forEach((t, i) => { const x = f[i] * fd - start; to.set(t, x); a1 = Math.min(a1, x); b1 = Math.max(b1, x); }); if (l.length > 1 && pushed) size.set(c.uid, (f[f.length - 1] - f[0]) * fd / Math.abs(l[l.length - 1] - l[0]));
    });
    const place = (t, uid) => sx === 1 ? t : spots.get(uid).get(t), real = sx === 1 ? 1 : (back ? -1 : 1) * (b1 - a1) / (hi - lo);
    const by = uid => (back ? -1 : 1) * (times.get(uid).size < 2 ? 1 : size.get(uid) || Math.abs(real)); // how much the handles of a curve stretch; a keyframe on its own only moves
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
      const kinds = new Map(); sel.forEach((_, c) => kinds.set(c.uid, c)); // travel along a path never runs backwards
      retime(out, sel, place, stays);
      kinds.forEach((c, uid) => { const old = c.prop.keys, now = out.get(uid), mine = times.get(uid), own = by(uid), q = u => u === 'n' ? own : Math.abs(own);
        now.forEach((key, n) => { if (!key.ei || !mine.has(key.o)) return; ['i', 'o'].forEach(side => {
          const from = (side === 'o') !== back ? 1 : -1, a = old[key.o + from], b = now[n + (side === 'o' ? 1 : -1)], list = side === 'o' ? key.eo : key.ei;
          // A handle keeps its share of the new length, also when the keyframe next to it stayed behind
          const f = a && b ? Math.abs(a.t - old[key.o].t) * Math.abs(own) / Math.abs(b.t - key.t) : 1;
          list.forEach((e, d) => { if (e) list[d] = [e[0] / q(c.kind), clampInf(Math.abs(f - 1) < 1e-9 ? e[1] : e[1] * f)]; });
        }); });
      });
    }, true);
    return { keys, sx: real, sy, clipped, merged };
  }
  /* Retime: vertical lines cut the selected keyframes into parts, and moving a line stretches the part on one side and squeezes the one on the other.
     from and to: the lines before and after, in order. Values stay, handles keep their share of the way, and a keyframe that was smooth stays smooth.
     The other keyframes of the same curves come along: those outside are pushed by as much as the start or the end line moves, a ripple edit. */
  const whole = sel => new Map([...sel.keys()].map(c => [c, c.prop.keys.map((_, k) => k)]));
  const warp = (from, to) => t => {
    let n = 1; while (n < from.length - 1 && t > from[n]) n++;
    const a = from[n - 1], b = from[n]; const last = from.length - 1; if (t <= from[0] - EPS) return t + to[0] - from[0]; if (t >= from[last] + EPS) return t + to[last] - from[last]; return to[n - 1] + (t - a) * (to[n] - to[n - 1]) / (b - a);
  };
  function retimeKeys(sel, from, to, fd, start) {
    sel = whole(sel);
    const at = warp(from, to), grid = t => Math.round((at(t) + start) / fd), taken = new Map(); // on the grid, except where two keyframes would end up on the same spot and one would be lost
    sel.forEach((ks, c) => { if (taken.has(c.uid)) return; const n = new Map(); taken.set(c.uid, n); new Set([...sel].filter(([o]) => o.uid === c.uid).flatMap(([, l]) => l)).forEach(k => { const f = grid(c.prop.keys[k].t); n.set(f, (n.get(f) || 0) + 1); }); });
    const place = (t, uid) => { const f = grid(t); return taken.get(uid).get(f) > 1 ? at(t) : f * fd - start; };
    return replace(sel, place);
  }
  function replace(sel, place) { // new times for keyframes, their handles keep their share of the way
    return edit(sel, out => {
      const mine = new Map(); sel.forEach((ks, c) => { if (!mine.has(c.uid)) mine.set(c.uid, { c, set: new Set() }); ks.forEach(k => mine.get(c.uid).set.add(k)); });
      retime(out, sel, place);
      mine.forEach(({ c, set }, uid) => { const old = c.prop.keys, now = out.get(uid);
        now.forEach((key, n) => {
          if (!key.ei || !key.eo) return; const was = old[key.o], k = key.o, r = [[k - 1, n - 1], [k + 1, n + 1]].map(([a, b]) => old[a] && now[b] ? Math.abs(now[b].t - key.t) / Math.abs(old[a].t - was.t) : 1);
          if (!set.has(k) || r.every(x => Math.abs(x - 1) < 1e-9)) return;
          key.ei = was.ei.map(e => e && [e[0] / r[0], e[1]]); key.eo = was.eo.map(e => e && [e[0] / r[1], e[1]]);
          if (old[k - 1] && old[k + 1] && was.it === 'B' && was.ot === 'B') was.ei.forEach((e, d) => { // one angle before, one angle after
            const o = was.eo[d]; if (!e || !o || Math.abs(e[0] - o[0]) > 1e-3 * Math.max(1, Math.abs(e[0]))) return; const s = (key.ei[d][0] + key.eo[d][0]) / 2; key.ei[d] = [s, key.ei[d][1]]; key.eo[d] = [s, key.eo[d][1]];
          });
        });
      });
    }, true);
  }
  /* The selected keyframes that stand between frames go to the closest whole frame. Never two on one frame, and never past a keyframe that is not selected:
     then the closest free frame is taken. stuck: how many stay where they are, because there are fewer free frames than keyframes. */
  function toFrames(sel, fd, start) {
    const to = new Map(), mine = new Map(); let moved = 0, stuck = 0; sel.forEach((ks, c) => { if (!mine.has(c.uid)) mine.set(c.uid, { ts: c.prop.keys.map(k => k.t), set: new Set() }); ks.forEach(k => mine.get(c.uid).set.add(k)); });
    mine.forEach(({ ts, set }, uid) => { const now = new Map(), at = t => (t + start) / fd; to.set(uid, now);
      for (let i = 0; i < ts.length; i++) { if (!set.has(i)) continue; let j = i; while (set.has(j + 1)) j++;
        const lo = i ? Math.floor(at(ts[i - 1]) + .01) + 1 : -Infinity, hi = j < ts.length - 1 ? Math.ceil(at(ts[j + 1]) - .01) - 1 : Infinity, run = ts.slice(i, j + 1), off = t => Math.abs(at(t) - Math.round(at(t))) > .002;
        if (hi - lo + 1 < run.length) stuck += run.filter(off).length;
        else { const f = []; run.forEach((t, n) => f.push(Math.max(Math.round(at(t)), n ? f[n - 1] + 1 : lo))); for (let n = f.length - 1; n >= 0; n--) f[n] = Math.min(f[n], n < f.length - 1 ? f[n + 1] - 1 : hi);
          run.forEach((t, n) => { if (Math.abs(at(t) - f[n]) > .002) { now.set(t, f[n] * fd - start); moved++; } }); }
        i = j;
      } });
    return { keys: moved ? replace(whole(sel), (t, uid) => { const m = to.get(uid); return m.has(t) ? m.get(t) : t; }) : null, to, moved, stuck };
  }
  function alignTo(sel, t) { // of every parameter, the first selected keyframe comes to t and the others keep their distance to it. Null when all are there already
    const first = new Map(); sel.forEach((ks, c) => ks.forEach(k => first.set(c.uid, Math.min(first.has(c.uid) ? first.get(c.uid) : Infinity, c.prop.keys[k].t))));
    return [...first.values()].every(f => Math.abs(f - t) < 1e-5) ? null : edit(sel, out => retime(out, sel, (x, uid) => x + t - first.get(uid)), true);
  }
  // How far line n can go before two keyframes of one curve would end up on the same frame
  function retimeRoom(sel, lines, n, fd) {
    sel = whole(sel);
    const least = (a, b) => { // the smallest length the part from a to b can have
      let f = 0; sel.forEach((ks, c) => { const ts = ks.map(k => c.prop.keys[k].t).sort((x, y) => x - y); for (let i = 1; i < ts.length; i++) if (ts[i] > a + EPS && ts[i - 1] < b - EPS) f = Math.max(f, fd / (ts[i] - ts[i - 1])); });
      return Math.max(fd, Math.min(1, f) * (b - a));
    };
    return [n ? lines[n - 1] + least(lines[n - 1], lines[n]) : -Infinity, n < lines.length - 1 ? lines[n + 1] - least(lines[n], lines[n + 1]) : Infinity];
  }
  // Every group of curves later than the one before it, by the same number of frames; group(curve) is its number, 0 stays where it is
  function stagger(sel, group, step) {
    return edit(sel, out => { new Map([...sel.keys()].map(c => [c.uid, group(c)])).forEach((n, uid) => { if (n && step) retime(out, new Map([...sel].filter(([c]) => c.uid === uid)), t => t + n * step); }); }, true);
  }
  // The same in value: every group higher (or lower) than the one before it by the same amount
  function staggerValues(sel, group, step) {
    let clipped = false; const keys = edit(sel, out => sel.forEach((ks, c) => { const n = c.kind === 'n' ? group(c) : 0; if (!n || !step) return;
      ks.forEach(k => c.dims.forEach(d => { const key = out.get(c.uid)[k], v = c.prop.keys[k].v[d] + n * step; key.v[d] = limit(c.prop, v); if (Math.abs(key.v[d] - v) > 1e-6) clipped = true; })); }), true);
    return { keys, clipped };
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
  const FIELDS = ['keyTime', 'keyValue', 'leftTime', 'leftValue', 'leftInfluence', 'rightTime', 'rightValue', 'rightInfluence'];
  function readField(c, k, field, fd, start) {
    const w = view(c, c.prop.keys);
    if (field === 'keyTime') return (w.keys[k].t + (start || 0)) / fd;
    if (c.kind === 't' && (field === 'keyValue' || !c.prop.keys[k].ei)) return field === 'keyTime' ? (w.keys[k].t + (start || 0)) / fd : null;
    if (field === 'keyValue') return w.val(k);
    const side = field[0] === 'l' ? 'i' : 'o';
    if (!w.has(k, side) || w.ease(k, side).type !== 'B') return null;
    if (/Influence/.test(field)) return unmark(w.ease(k, side).i);
    const o = w.offset(k, side);
    return /Time/.test(field) ? o.t / fd : o.v;
  }
  function setField(sel, field, entry, fd, start, broken) { // broken: the handle on the other side stays as it is
    /* entry.mirror: curves that go down get the opposite of what curves that go up get. When all of them go down there is nothing to mirror.
       For a keyframe the direction is that of its curve, for a handle that of the stretch it is on. */
    const way = (c, ks, k) => { const r = field === 'keyValue' ? reference(c, ks) : view(c, c.prop.keys).has(k, field[0] === 'l' ? 'i' : 'o') ? view(c, c.prop.keys).seg(k, field[0] === 'l' ? 'i' : 'o').dv : 0; return isFlat(r) ? 0 : Math.sign(r); };
    let mirror = !!entry.mirror && entry.rel && /Value/.test(field); if (mirror) mirror = [...sel].some(([c, ks]) => c.kind !== 't' && ks.some(k => way(c, ks, k) > 0));
    const next = (cur, sign = 1) => { const n = entry.rel ? cur + sign * entry.x : entry.x; return entry.whole ? Math.round(n) : n; }; // entry.whole: every number lands on a whole one
    return edit(sel, out => {
      if (field === 'keyTime') return retime(out, sel, t => next((t + (start || 0)) / fd) * fd - (start || 0));
      sel.forEach((ks, c) => {
        const base = view(c, c.prop.keys), w = view(c, out.get(c.uid));
        ks.forEach(k => {
          const sign = mirror && way(c, ks, k) < 0 ? -1 : 1;
          if (field === 'keyValue') {
            if (c.kind === 'n') c.dims.forEach(d => { w.keys[k].v[d] = limit(c.prop, next(c.prop.keys[k].v[d], sign)); });
            return;
          }
          const cur = readField(c, k, field, fd, start); if (cur === null) return;
          const side = field[0] === 'l' ? 'i' : 'o', q = side === 'o' ? 1 : -1, g = base.seg(k, side), o = base.offset(k, side);
          const timeBox = /Time/.test(field), x = next(cur, sign);
          if (/Influence/.test(field)) { w.setEase(k, side, base.ease(k, side).s, clampInf(x)); return; } // longer or shorter at the same angle, as in After Effects
          const i = timeBox ? clampInf(q * x * fd / g.dt * 100) : base.ease(k, side).i;
          const s = q * (timeBox ? o.v : x) / (i / 100 * g.dt), other = side === 'o' ? 'i' : 'o';
          w.setEase(k, side, s, i);
          if (!broken && base.linked(k)) w.setEase(k, other, s, base.ease(k, other).i);
        });
      });
    }, field === 'keyTime' || field === 'keyValue');
  }
  /* One keyframe: its left and right handles become mirror images, halfway between the two; a straight side gets a copy of the other one.
     Several keyframes: all their handles get the same time and the same value, the average of what they were, left ones mirrored. Different parameters
     share only the time, as their values have nothing in common. Null when there is nothing to match. */
  function equalHandles(sel) {
    const has = (w, k, s) => w.has(k, s) && w.ease(k, s).type === 'B', all = [...sel].flatMap(([c, ks]) => { const base = view(c, c.prop.keys); return ks.map(k => ({ c, k, base, sides: ['i', 'o'].filter(s => has(base, k, s)) })); }).filter(x => x.sides.length);
    const list = all.flatMap(x => x.sides.map(side => { const o = x.base.offset(x.k, side), q = side === 'o' ? 1 : -1, g = x.base.seg(x.k, side); return { ...x, side, t: q * o.t, v: q * o.v, room: g.dt, way: Math.sign(isFlat(o.v) ? g.dv : q * o.v) || 1 }; }));
    let how = null; const mean = l => l.reduce((n, x) => n + x, 0) / l.length;
    if (all.length > 1) how = 'all'; else if (all.length && all[0].sides.length === 2) how = 'both';
    else if (all.length) { const { c, k, base, sides } = all[0], far = sides[0] === 'i' ? 'o' : 'i'; if (base.has(k, far) && base.ease(k, far).type === 'L') how = 'copy'; }
    if (!how) return null;
    return edit(sel, out => {
      if (how === 'copy') {
        const x = list[0], far = x.side === 'i' ? 'o' : 'i', key = out.get(x.c.uid)[x.k], old = x.c.prop.keys;
        if (x.c.kind === 'n') { const a = old[far === 'o' ? x.k : x.k - 1], b = old[far === 'o' ? x.k + 1 : x.k]; (far === 'o' ? key.eo : key.ei).forEach((_, d, l) => { l[d] = [(b.v[d] - a.v[d]) / (b.t - a.t), 100 / 6]; }); } // the other dimensions keep their straight line
        if (far === 'o') key.ot = 'B'; else key.it = 'B'; list.push({ ...x, side: far, room: x.base.seg(x.k, far).dt });
      }
      const room = list.map(x => x.room), t = mean(list.map(x => x.t)), len = clamp(t, Math.max(...room) / 1000, Math.min(...room)), groups = new Map(); // a handle cannot reach past the next keyframe
      list.forEach(x => { const id = x.c.kind + propKey(x.c.prop) + '|' + x.c.dims; if (!groups.has(id)) groups.set(id, []); groups.get(id).push(x); });
      groups.forEach(l => { const v = mean(l.map(x => how === 'all' ? Math.abs(x.v) : x.v)); l.forEach(x => view(x.c, out.get(x.c.uid)).setEase(x.k, x.side, (how === 'all' ? x.way * v : v) / t, len / x.room * 100)); });
    });
  }
  /* Break: from here on the two handles of a keyframe move on their own. Handles belong together as long as their speeds are equal, so a difference
     far too small to see takes them apart. It is kept in After Effects itself, also through undo and saving. Joining them gives both the angle halfway, and leaves their lengths. */
  const twoHandles = (w, k) => ['i', 'o'].every(s => w.has(k, s) && w.ease(k, s).type === 'B');
  function broken(sel) { // true when every selected keyframe with two handles is broken
    let some = false; for (const [c, ks] of sel) { const w = view(c, c.prop.keys); for (const k of ks) if (twoHandles(w, k)) { if (w.linked(k)) return false; some = true; } } return some;
  }
  function joinTangents(sel) {
    let done = false;
    const keys = edit(sel, out => sel.forEach((ks, c) => { const base = view(c, c.prop.keys), w = view(c, out.get(c.uid)); ks.forEach(k => { if (!twoHandles(base, k) || base.linked(k)) return; const a = base.ease(k, 'i'), b = base.ease(k, 'o'), s = (a.s + b.s) / 2; w.setEase(k, 'i', s, a.i); w.setEase(k, 'o', s, b.i); done = true; }); }));
    return done ? keys : null;
  }
  function breakTangents(sel) {
    let done = false;
    const keys = edit(sel, out => sel.forEach((ks, c) => { const base = view(c, c.prop.keys), w = view(c, out.get(c.uid)); ks.forEach(k => { if (!base.linked(k)) return; const e = base.ease(k, 'o'); w.setEase(k, 'o', e.s + 1e-3 * Math.max(1, Math.abs(e.s)), e.i); done = true; }); }));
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
  /* Time grid that lives with the zoom. f0..f1: frames in view; px: pixels per frame. Its levels lie on top of each other: frames, about a sixth of a second, seconds, 5 and 10 seconds, minutes and so on.
     Each one has a strength from 0 to 1 that only depends on how far apart its lines are on the screen, so zooming in fades finer lines in and zooming out fades them away.
     The one inside a second divides it evenly: 4 frames at 24, 5 at 25 and 30, 10 at 60. Returns the levels, finest first, as { lines, strength }, and the numbers in the ruler as [frame, opacity]: those that the next step up or down does not have fade out before it takes over. */
  function timeGrid(fps, f0, f1, px) {
    fps = Math.max(1, Math.round(fps));
    let part = 0; for (let d = 2; d < fps; d++) if (fps % d === 0 && (!part || Math.abs(d - fps / 6) < Math.abs(part - fps / 6))) part = d;
    const list = z => { const out = []; for (let n = Math.ceil(f0 / z - 1e-9); n * z <= f1; n++) out.push(n * z || 0); return out; };
    const steps = [1, part, part && fps / 2 % part === 0 ? fps / 2 : 0, ...[1, 2, 5, 10, 15, 30, 60, 300, 600, 3600].map(s => s * fps)].filter((z, i, a) => z && a.indexOf(z) === i), ROOM = 36, i = steps.findIndex(z => z * px >= ROOM), at = i < 0 ? steps.length - 1 : i, z = steps[at], on = (f, k) => !steps[k] || f % steps[k] === 0;
    const levels = [1, part, ...[1, 5, 10, 60, 600, 3600].map(s => s * fps)].filter(Boolean).map(z => ({ z, strength: clamp(Math.log(z * px / 12) / Math.log(20), 0, 1) })).filter(l => l.strength > .01).map(l => ({ lines: list(l.z), strength: l.strength }));
    return { levels, numbers: list(z).map(f => [f, Math.min(on(f, at + 1) ? 1 : clamp((z * px - ROOM) / 6, 0, 1), on(f, at - 1) ? 1 : clamp((ROOM * z / steps[at - 1] - z * px) / 9, 0, 1))]) };
  }
  /* The same for values: lines at 1, 5, 10, 50, 100 and so on, each level fading with the distance between its lines. px: pixels per unit.
     The numbers go in steps of 1, 2, 5, 10; those that the next step up or down does not have fade out before it takes over. Returned as [value, opacity]. */
  function valueGrid(v0, v1, px) {
    const list = z => { const out = []; for (let n = Math.ceil(v0 / z - 1e-9); n * z <= v1; n++) out.push(+(n * z).toPrecision(12) || 0); return out; };
    const levels = []; for (let e = Math.floor(Math.log10(12 / px)) - 1, stop = Math.log10((v1 - v0) || 1) + 1; e <= stop; e++) [1, 5].forEach(m => { const z = m * 10 ** e, strength = clamp(Math.log(z * px / 12) / Math.log(20), 0, 1); if (strength > .01) levels.push({ lines: list(z), strength }); });
    const ROOM = 31, step = i => [1, 2, 5][((i % 3) + 3) % 3] * 10 ** Math.floor(i / 3); let i = Math.floor(Math.log10(ROOM / px)) * 3 - 1; while (step(i) * px < ROOM) i++;
    const z = step(i), gap = z * px, high = ROOM * z / step(i - 1), on = (v, s) => Math.abs(v / s - Math.round(v / s)) < 1e-6;
    return { levels, numbers: list(z).map(v => [v, Math.min(on(v, step(i + 1)) ? 1 : clamp((gap - ROOM) / 5, 0, 1), on(v, step(i - 1)) ? 1 : clamp((high - gap) / 8, 0, 1))]) };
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

  /* Keyframes that change nothing: without them the curve is the same at every moment, like one in the middle of a level stretch or of a straight line.
     list: all curves of one property. Returns their numbers. One keyframe always stays, and with a loop the first and last stay too, since they set its length. */
  function unusedKeys(list, fd) {
    const c0 = list[0], keys = c0.prop.keys, n = keys.length, gone = [], loops = (c0.prop.loop || []).some(Boolean); if (c0.kind === 't' || n < 2) return gone;
    const same = (c, a, b, left, right) => { // is the curve from keyframe a to b what it would be with only left and right there
      const was = keys.slice(a, b + 1), now = left === right ? [keys[left]] : [keys[left], keys[right]], w = view(c, was), vs = was.map((_, i) => w.val(i)), size = Math.max(...vs) - Math.min(...vs);
      if (c.kind === 's') return was.every((k, i) => k.v.every((x, d) => Math.abs(x - was[0].v[d]) < 1e-6) && Math.abs(vs[i] - vs[0]) < 1e-6); // on a path only standing still counts
      const tol = Math.min(1e-3, Math.max(1e-6, size * 1e-4)), t0 = was[0].t, t1 = was[was.length - 1].t, steps = Math.min(400, Math.max(8, Math.round((t1 - t0) / fd) * 2)), ts = was.map(k => k.t);
      for (let i = 0; i <= steps; i++) ts.push(t0 + (t1 - t0) * i / steps);
      return ts.every(t => Math.abs(valueAt(c, was, t) - valueAt(c, now, t)) <= tol);
    };
    let kept = -1;
    for (let k = 0; k < n; k++) {
      const first = kept < 0, last = k === n - 1; let drop = false;
      if (first && last || (first || last) && loops) drop = false;
      else if (first) drop = list.every(c => same(c, k, k + 1, k + 1, k + 1));
      else if (last) drop = list.every(c => same(c, kept, k, kept, kept));
      else drop = list.every(c => same(c, kept, k + 1, kept, k + 1));
      if (drop) gone.push(k); else kept = k;
    }
    return gone;
  }
  function withoutKeys(prop, gone) { const set = new Set(gone); return cloneKeys(prop.keys).filter((_, i) => !set.has(i)); } // leaves the handles of the others alone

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

  root.Core = { alignTo, toFrames, retimeKeys, retimeRoom, stagger, staggerValues, clamp, view, buildCurves, valueAt, distances, dragHandles, dragKeys, duplicateKeys, splitKeys, insertKey, hasTerms, nameMatches, timeGrid, valueGrid, equalHandles, alignTangents, broken, joinTangents, breakTangents, scaleKeys, middle, isFitted, loopRound, loopedAt, endSpeed, flipTime, flipValues, separated, isPicked, copy, pasteValues, pasteEasing, pasteNew, presetFrom, goodPreset, applyPreset, setType, parseEntry, readField, setField, removeKeys, stillThere, unusedKeys, withoutKeys, makeOp, FIELDS };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.Core;
})(typeof window !== 'undefined' ? window : globalThis);
