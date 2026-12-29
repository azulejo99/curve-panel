const C = require('../panel/js/core.js'), A = require('assert'), test = require('node:test');
const near = (a, b, e = 1e-6) => A.ok(Math.abs(a - b) < e, `${a} != ${b}`);
const key = (o, t, v, s = 0, i = 100 / 3, ty = 'B') => ({ o, t, v: [v], it: ty, ot: ty, ei: [[s, i]], eo: [[s, i]] });
let n = 1; const mk = (keys, x = {}) => C.buildCurves(n++, Object.assign({ path: [1], chain: [['T', 'T'], ['P', 'P']], name: 'p', label: 'p', kind: 'n', dims: 1, keys }, x))[0];
const up = () => mk([key(0, 0, 0), key(1, 1, 90)]), down = () => mk([key(0, 0, 100), key(1, 2, 50)]);
test('easing matches known formula: midpoint of symmetric ease', () => { const c = up(); near(C.valueAt(c, c.prop.keys, .5), 45); });
test('speed at a key equals the stored speed', () => { const c = mk([key(0, 0, 0, 40, 50), key(1, 1, 90, 10, 70)]); near(C.valueAt(c, c.prop.keys, 1e-5) / 1e-5, 40, .05); });
test('handles follow direction and size', () => {
  const a = up(), b = down(), r = C.dragHandles(new Map([[a, [0]], [b, [0]]]), { curve: a, k: 0, side: 'o' }, 0, 9, 'free', false, false);
  near(C.view(a, r.get(a.uid)).offset(0, 'o').v, 9); near(C.view(b, r.get(b.uid)).offset(0, 'o').v, -5);
  const s = C.dragHandles(new Map([[a, [0]], [b, [0]]]), { curve: a, k: 0, side: 'o' }, 0, 9, 'free', false, true);
  near(C.view(b, s.get(b.uid)).offset(0, 'o').v, 9); near(a.prop.keys[0].eo[0][0], 0);
});
test('Same amount: handles also move the same time sideways', () => {
  const a = up(), b = down(), S = new Map([[a, [0, 1]], [b, [0, 1]]]), at = (r, c, k, s) => C.view(c, r.get(c.uid)).offset(k, s).t, was = (c, k, s) => C.view(c, c.prop.keys).offset(k, s).t;
  for (const mode of ['free', 'length']) for (const g of [{ curve: a, k: 0, side: 'o' }, { curve: b, k: 1, side: 'i' }]) { const gap = g.curve === a ? 1 : 2;
    const same = C.dragHandles(S, g, 20, mode === 'free' ? 7 : 0, mode, false, true), prop = C.dragHandles(S, g, 20, 0, mode, false, false);
    for (const c of [a, b]) { near(at(same, c, 0, 'o') - was(c, 0, 'o'), .2 * gap); near(at(same, c, 1, 'i') - was(c, 1, 'i'), -.2 * gap); near(at(prop, c, 0, 'o') - was(c, 0, 'o'), .2 * (c === a ? 1 : 2)); }
    if (mode === 'free') near(Math.abs(C.view(b, same.get(b.uid)).offset(0, 'o').v), 7); }
  const r = C.dragHandles(S, { curve: b, k: 0, side: 'o' }, 60, 0, 'free', false, true); near(at(r, a, 0, 'o'), 1); near(at(r, b, 0, 'o'), 2 / 3 + 1.2, 1e-3 + .01); // each stops at its own neighbour
});
test('linked, single, length and angle modes', () => {
  const c = mk([key(0, 0, 0), key(1, 1, 50, 50), key(2, 2, 100)]), S = new Map([[c, [1]]]), g = { curve: c, k: 1, side: 'o' }, e = (r, s) => C.view(c, r.get(c.uid)).ease(1, s);
  let r = C.dragHandles(S, g, 10, 5, 'free', false); near(e(r, 'i').s, e(r, 'o').s); near(e(r, 'i').i, 100 / 3);
  r = C.dragHandles(S, g, 10, 9, 'free', true); near(e(r, 'i').s, 50); A.ok(e(r, 'o').s !== 50);
  r = C.dragHandles(S, g, 10, 5, 'length', false); near(e(r, 'i').i, 100 / 3 + 10); near(e(r, 'o').s, 50);
  r = C.dragHandles(S, g, 10, 5, 'length', true); near(e(r, 'i').i, 100 / 3);
  r = C.dragHandles(S, g, 10, 5, 'angle', false); near(e(r, 'o').i, 100 / 3);
  r = C.dragHandles(S, g, 500, 0, 'length', true); near(e(r, 'o').i, 100);
});
test('keyframes mirror; whole curve shifts together', () => {
  const a = up(), b = down(); let r = C.dragKeys(new Map([[a, [1]], [b, [1]]]), a, 0, 9);
  near(r.get(a.uid)[1].v[0], 99); near(r.get(b.uid)[1].v[0], 45);
  const p = mk([key(0, 0, 0), key(1, 1, 50), key(2, 2, 10)]); r = C.dragKeys(new Map([[p, [0, 1, 2]]]), p, 0, 5);
  A.deepEqual(r.get(p.uid).map(k => k.v[0]), [5, 55, 15]);
});
test('retime reorders, replaces, and produces minimal ops', () => {
  const c = mk([key(0, 0, 0), key(1, 1, 50), key(2, 2, 10)]);
  let r = C.dragKeys(new Map([[c, [0]]]), c, 1, 0).get(c.uid); A.deepEqual(r.map(k => k.o), [0, 2]);
  let op = C.makeOp(1, c.prop, r); A.deepEqual(op.del, [2]); A.deepEqual(op.move, [{ k: 1, t: 1 }]);
  r = C.dragKeys(new Map([[c, [0]]]), c, 1.5, 0).get(c.uid); A.deepEqual(r.map(k => k.o), [1, 0, 2]);
  A.equal(C.makeOp(1, c.prop, c.prop.keys), null);
});
test('smooth stops at every keyframe and never overshoots', () => {
  const c = mk([key(0, 0, 0, 0, 16, 'L'), key(1, 1, 1, 0, 16, 'L'), key(2, 2, 100, 0, 16, 'L'), key(3, 3, 50, 0, 16, 'L')]);
  const k = C.setType(new Map([[c, [0, 1, 2, 3]]]), 'smooth').get(c.uid), w = C.view(c, k);
  [0, 1, 2, 3].forEach(i => { near(k[i].ei[0][0], 0); near(k[i].eo[0][0], 0); near(k[i].eo[0][1], 100 / 3); }); A.ok(k.every(x => x.it === 'B' && !('pend' in x)));
  let last = -1; for (let t = 0; t <= 2; t += .01) { const v = C.valueAt(c, k, t); A.ok(v >= last - 1e-6); last = v; }
});
test('step and linear', () => {
  const c = up(), S = new Map([[c, [0, 1]]]); let k = C.setType(S, 'step').get(c.uid); near(C.valueAt(c, k, .99), 0);
  k = C.setType(S, 'linear').get(c.uid); near(C.valueAt(c, k, .25), 22.5, 1e-5);
});
test('mixed XYZ smooth leaves other dimension shape alone', () => {
  const P = (o, t, v) => ({ o, t, v, it: 'L', ot: 'L', ei: [[0, 16], [0, 16]], eo: [[0, 16], [0, 16]] });
  const cs = C.buildCurves(99, { path: [1], name: 's', label: 's', kind: 'n', dims: 2, keys: [P(0, 0, [0, 0]), P(1, 1, [10, 40])] });
  A.equal(cs.length, 2); const k = C.setType(new Map([[cs[0], [0, 1]]]), 'smooth').get(cs[0].uid); near(C.valueAt(cs[1], k, .25), 10, 1e-4);
});
test('number boxes', () => {
  A.deepEqual(C.parseEntry('+10'), { rel: true, x: 10 }); A.deepEqual(C.parseEntry('-10'), { rel: false, x: -10 }); A.deepEqual(C.parseEntry('-=10'), { rel: true, x: -10 }); A.deepEqual(C.parseEntry('+=2.5'), { rel: true, x: 2.5 }); A.deepEqual(C.parseEntry('-.5'), { rel: false, x: -.5 });
  A.deepEqual(C.parseEntry('=-10'), { rel: false, x: -10 }); A.deepEqual(C.parseEntry('\u221212'), { rel: false, x: -12 }); A.equal(C.parseEntry('abc'), null);
  const c = up(), S = new Map([[c, [0]]]), fd = 1 / 25, r = C.setField(S, 'rightTime', C.parseEntry('10'), fd).get(c.uid);
  near(C.view(c, r).offset(0, 'o').t / fd, 10);
  const m = C.setField(S, 'rightValue', C.parseEntry('20'), fd).get(c.uid); near(C.view(c, m).offset(0, 'o').v, 20);
});
test('position distance follows curved path length', () => {
  const h = 4 / 3 * (Math.SQRT2 - 1) * 100; near(C.distances([{ v: [100, 0], so: [0, h] }, { v: [0, 100], si: [h, 0] }])[1], Math.PI * 50, .1);
});
test('smoothing X and Y together smooths both', () => {
  const P = (o, t, v) => ({ o, t, v, it: 'L', ot: 'L', ei: [[0, 16], [0, 16]], eo: [[0, 16], [0, 16]] });
  const cs = C.buildCurves(98, { path: [1], name: 's', label: 's', kind: 'n', dims: 2, keys: [P(0, 0, [0, 0]), P(1, 1, [10, 40])] });
  const k = C.setType(new Map(cs.map(c => [c, [0, 1]])), 'smooth').get(cs[0].uid); cs.forEach(c => near(C.view(c, k).ease(0, 'o').s, 0));
});
test('duplicate keeps originals and easing', () => {
  const c = mk([key(0, 0, 0), key(1, 1, 50, 20, 40)]), k = C.duplicateKeys(new Map([[c, [1]]]), c, 1, 0).get(c.uid);
  A.deepEqual(k.map(x => x.t), [0, 1, 2]); near(k[2].ei[0][1], 40); A.deepEqual(k.map(x => C.isPicked(k, x, [1])), [false, false, true]);
  const op = C.makeOp(1, c.prop, k); A.equal(op.add.length, 1); A.equal(op.move.length, 0); A.equal(op.del.length, 0);
  const over = C.duplicateKeys(new Map([[c, [0]]]), c, 1, 0).get(c.uid); A.deepEqual(over.map(x => x.t), [0, 1]); A.deepEqual(C.makeOp(1, c.prop, over).del, [2]);
});
test('split slides along the handle, stays straight between, stops at neighbours', () => {
  const c = mk([key(0, 0, 0), key(1, 1, 50, 80), key(2, 2, 100)]), S = new Map([[c, [1]]]);
  const k = C.splitKeys(S, .2, .04).get(c.uid); A.deepEqual(k.map(x => +x.t.toFixed(6)), [0, .8, 1.2, 2]); near(k[1].v[0], 34); near(k[2].v[0], 66);
  near(C.valueAt(c, k, 1), 50); near(C.valueAt(c, k, .9), 42); near(C.view(c, k).ease(1, 'i').s, 80); near(C.view(c, k).ease(2, 'o').s, 80);
  const far = C.splitKeys(S, -9, .04).get(c.uid); near(far[1].t, .04); near(far[2].t, 1.96); const op = C.makeOp(1, c.prop, k); A.equal(op.move.length, 1); A.equal(op.add.length, 1);
});
test('paste easing keeps shape across size and direction, and repeats', () => {
  const a = mk([key(0, 0, 0, 30, 80), key(1, 1, 90, 0, 60)]), clip = C.copy(new Map([[a, [0, 1]]])), b = mk([key(0, 0, 1000, 0, 16, 'L'), key(1, 2, 500, 0, 16, 'L'), key(2, 4, 700, 0, 16, 'L')]);
  const k = C.pasteEasing(clip, new Map([[b, [0, 1, 2]]])).get(b.uid);
  for (const u of [.2, .5, .8]) { const f = C.valueAt(a, a.prop.keys, u) / 90; near((C.valueAt(b, k, u * 2) - 1000) / -500, f, 1e-5); near((C.valueAt(b, k, 2 + u * 2) - 500) / 200, f, 1e-5); }
  A.deepEqual(k.map(x => x.v[0]), [1000, 500, 700]);
});
test('paste values: exact, relative, repeat, other property refused', () => {
  const a = mk([key(0, 0, 100), key(1, 1, 300)]), clip = C.copy(new Map([[a, [0, 1]]])), b = mk([key(0, 0, 500), key(1, 1, 0), key(2, 2, 0)]), S = new Map([[b, [0, 1, 2]]]), v = r => r.get(b.uid).map(x => x.v[0]);
  A.deepEqual(v(C.pasteValues(clip, S, false)), [100, 300, 100]); A.deepEqual(v(C.pasteValues(clip, S, true)), [500, 700, 500]);
  const o = mk([key(0, 0, 5)], { chain: [['T', 'T'], ['Q', 'Q']] }); near(C.pasteValues(clip, new Map([[o, [0]]]), false).get(o.uid)[0].v[0], clip.items[0].keys[0].v[0]); near(C.pasteValues(clip, new Map([[o, [0]]]), true).get(o.uid)[0].v[0], 5);
});
const pos = (o, t, v, s, i, x = {}) => Object.assign({ o, t, v, it: 'B', ot: 'B', ei: [[s, i]], eo: [[s, i]], si: [0, 0, 0], so: [0, 0, 0] }, x);
const track = (list, t) => C.valueAt({ dims: [0], kind: 'n' }, list.map(k => Object.assign({}, k, { v: [k.v] })), t);
test('separating a straight Position keeps the motion exactly', () => {
  const keys = [pos(0, 0, [0, 100, 0], 0, 80), pos(1, 1, [300, -300, 0], 200, 40), pos(2, 3, [300, 200, 0], 0, 60)], [x, y] = C.separated({ keys }, 2), c = { dims: [0], kind: 's' }, D = C.distances(keys);
  for (let t = 0.05; t < 3; t += .1) { const k = t < 1 ? 0 : 1, f = (C.valueAt(c, keys, t) - D[k]) / (D[k + 1] - D[k]); near(track(x, t), keys[k].v[0] + f * (keys[k + 1].v[0] - keys[k].v[0]), 1e-4); near(track(y, t), keys[k].v[1] + f * (keys[k + 1].v[1] - keys[k].v[1]), 1e-4); }
});
test('linear and hold stay linear and hold when separated', () => {
  const keys = [pos(0, 0, [0, 0, 0], 0, 16, { it: 'L', ot: 'L' }), pos(1, 1, [10, 20, 0], 0, 16, { it: 'L', ot: 'H' }), pos(2, 2, [0, 0, 0], 0, 16, { it: 'L', ot: 'L' })], [x, y] = C.separated({ keys }, 2);
  near(track(x, .5), 5, 1e-4); near(track(y, 1.9), 20); A.equal(x[0].ot, 'L');
});
test('separating a curved path stays close to it', () => {
  const h = 4 / 3 * (Math.SQRT2 - 1) * 500, keys = [pos(0, 0, [500, 0, 0], 0, 60, { so: [0, h, 0] }), pos(1, 2, [0, 500, 0], 0, 60, { si: [h, 0, 0] })], [x, y] = C.separated({ keys }, 2), c = { dims: [0], kind: 's' };
  let worst = 0; for (let t = 0; t <= 2; t += .02) { const a = C.valueAt(c, keys, t) / 500; worst = Math.max(worst, Math.hypot(track(x, t) - 500 * Math.cos(a), track(y, t) - 500 * Math.sin(a))); }
  console.log('quarter circle, radius 500: furthest off by ' + worst.toFixed(2) + ' px'); A.ok(worst < 32); // brute force cannot get below about 24 px per axis: one curve per axis cannot trace this exactly
});
test('both ends of a move selected: the far handle mirrors', () => {
  const a = up(), b = down(), S = new Map([[a, [0, 1]], [b, [0, 1]]]), g = { curve: a, k: 0, side: 'o' };
  let r = C.dragHandles(S, g, 20, 9, 'free', false); const off = (c, k, s) => C.view(c, r.get(c.uid)).offset(k, s);
  near(off(a, 0, 'o').v, 9); near(off(a, 1, 'i').v, -9); near(off(a, 1, 'i').t, -off(a, 0, 'o').t); near(off(b, 0, 'o').v, -5); near(off(b, 1, 'i').v, 5);
  for (const t of [.1, .3, .45]) near(C.valueAt(a, r.get(a.uid), t) + C.valueAt(a, r.get(a.uid), 1 - t), 90, 1e-5);
  r = C.dragHandles(S, { curve: a, k: 1, side: 'i' }, 20, -9, 'free', false); near(off(a, 0, 'o').v, 9);
  r = C.dragHandles(S, g, 20, 9, 'length', false); near(off(a, 1, 'i').t, -(100 / 3 + 20) / 100); near(off(a, 1, 'i').v, 0);
  r = C.dragHandles(S, g, 20, 9, 'free', true); near(off(a, 1, 'i').v, 0); near(off(a, 1, 'i').t, -1 / 3);
  r = C.dragHandles(new Map([[a, [0]]]), g, 20, 9, 'free', false); near(off(a, 1, 'i').t, -1 / 3);
});
test('mirroring keeps smooth middle keys smooth and splits peaks by direction', () => {
  const c = mk([key(0, 0, 0), key(1, 1, 50, 50), key(2, 2, 100)]), g = { curve: c, k: 0, side: 'o' };
  let w = C.view(c, C.dragHandles(new Map([[c, [0, 1, 2]]]), g, 10, 5, 'free', false).get(c.uid)); A.ok(w.linked(1)); near(w.ease(1, 'i').i, 100 / 3 + 10);
  const p = mk([key(0, 0, 0), key(1, 1, 50), key(2, 2, 0)]); w = C.view(p, C.dragHandles(new Map([[p, [0, 1, 2]]]), { curve: p, k: 0, side: 'o' }, 0, 5, 'free', false).get(p.uid));
  A.ok(w.ease(1, 'i').s > 0 && w.ease(1, 'o').s < 0);
});
test('adding a keyframe leaves the curve exactly as it was', () => {
  const c = mk([key(0, 0, 0, 30, 80), key(1, 2, 90, -10, 60)]);
  for (const t of [.2, 1, 1.72]) { const k = C.insertKey(c, t).get(c.uid); A.equal(k.length, 3); for (let x = 0; x <= 2; x += .05) near(C.valueAt(c, k, x), C.valueAt(c, c.prop.keys, x), 1e-4); }
  A.equal(C.insertKey(c, 2), null);
  const op = C.makeOp(1, c.prop, C.insertKey(c, 1).get(c.uid)); A.equal(op.add.length, 1); A.deepEqual(op.set.map(x => x.k), [1, 2]); A.equal(op.move.length + op.del.length, 0);
});
test('adding to linear, held and end stretches', () => {
  const L = mk([key(0, 0, 0, 0, 16, 'L'), key(1, 1, 90, 0, 16, 'L')]); let k = C.insertKey(L, .5).get(L.uid); near(k[1].v[0], 45); A.equal(k[1].it + k[1].ot, 'LL');
  const H = mk([key(0, 0, 7, 0, 16, 'H'), key(1, 1, 90, 0, 16, 'L')]); k = C.insertKey(H, .5).get(H.uid); near(k[1].v[0], 7); near(C.valueAt(H, k, .9), 7);
  const e = mk([key(0, 1, 5, 60, 50), key(1, 2, 90, 60, 50)]); k = C.insertKey(e, 3).get(e.uid); near(C.valueAt(e, k, 2.5), 90); near(C.valueAt(e, k, 1.4), C.valueAt(e, e.prop.keys, 1.4)); k = C.insertKey(e, .5).get(e.uid); near(C.valueAt(e, k, .8), 5);
});
test('adding to a joined, curved Position keeps path and timing', () => {
  const h = 4 / 3 * (Math.SQRT2 - 1) * 500, keys = [pos(0, 0, [500, 0, 0], 0, 60, { so: [0, h, 0] }), pos(1, 2, [0, 500, 0], 0, 40, { si: [h, 0, 0] })], c = C.buildCurves(77, { path: [1], chain: [], label: 'p', kind: 's', dims: 3, keys })[0];
  const k = C.insertKey(c, .8).get(c.uid); near(Math.hypot(...k[1].v), 500, .3); for (let t = 0; t <= 2; t += .05) near(C.valueAt(c, k, t), C.valueAt(c, keys, t), .05);
  const op = C.makeOp(1, c.prop, k); A.ok(op.add[0].set.si && op.set.every(x => x.si && x.so));
});
test('flip time plays the curve backwards exactly', () => {
  const c = mk([key(0, 0, 0, 30, 80), key(1, .6, 40, 50, 30), key(2, 2, 90, -10, 60)]), k = C.flipTime(new Map([[c, [0, 1, 2]]])).get(c.uid);
  A.deepEqual(k.map(x => +x.t.toFixed(6)), [0, 1.4, 2]); for (let t = 0; t <= 2; t += .05) near(C.valueAt(c, k, t), C.valueAt(c, c.prop.keys, 2 - t), 1e-4);
  const h = mk([key(0, 0, 1, 0, 16, 'H'), key(1, 1, 2, 0, 16, 'L'), key(2, 2, 3, 0, 16, 'L')]), r = C.flipTime(new Map([[h, [0, 1, 2]]])).get(h.uid); A.equal(r[0].ot, 'L'); A.equal(r[1].ot, 'H');
  A.equal(C.flipTime(new Map([[c, [1]]])), null);
});
test('flip time on a curved joined Position retraces the path', () => {
  const h = 4 / 3 * (Math.SQRT2 - 1) * 500, keys = [pos(0, 0, [500, 0, 0], 0, 60, { so: [0, h, 0] }), pos(1, 2, [0, 500, 0], 100, 40, { si: [h, 0, 0] })], c = C.buildCurves(78, { path: [1], chain: [], label: 'p', kind: 's', dims: 3, keys })[0];
  const k = C.flipTime(new Map([[c, [0, 1]]])).get(c.uid), L = C.valueAt(c, keys, 2); for (let t = 0; t <= 2; t += .1) near(C.valueAt(c, k, t), L - C.valueAt(c, keys, 2 - t), 1e-3); A.ok(C.makeOp(1, c.prop, k).set.every(x => x.so && !x.fresh));
});
test('flip values around middle, lowest and highest', () => {
  const c = mk([key(0, 0, 10, 30, 80), key(1, 1, 90, -10, 60)]), S = new Map([[c, [0, 1]]]);
  for (const [p, q] of [['mid', 50], ['low', 10], ['high', 90]]) { const k = C.flipValues(S, p).get(c.uid); for (let t = 0; t <= 1; t += .1) near(C.valueAt(c, k, t), 2 * q - C.valueAt(c, c.prop.keys, t), 1e-4); }
  const o = mk([key(0, 0, 0), key(1, 1, 100)], { lo: 0, hi: 100 }); A.equal(C.flipValues(new Map([[o, [0, 1]]]), 'mid').clipped, false); A.equal(C.flipValues(new Map([[o, [0, 1]]]), 'high').clipped, true);
});
test('timing-only keyframes move, duplicate, flip and delete, and ignore value edits', () => {
  const T = (o, t) => ({ o, t, it: 'L', ot: 'L' }), c = C.buildCurves(79, { path: [1], chain: [], label: 'm', kind: 't', dims: 1, keys: [T(0, 0), T(1, 1)] })[0], S = new Map([[c, [0, 1]]]), one = new Map([[c, [1]]]), a = up();
  A.deepEqual(C.makeOp(1, c.prop, C.dragKeys(one, c, .4, 9).get(c.uid)).move, [{ k: 2, t: 1.4 }]); A.equal(C.makeOp(1, c.prop, C.duplicateKeys(one, c, .4, 0).get(c.uid)).add[0].set, null);
  A.equal(C.makeOp(1, c.prop, C.flipTime(S).get(c.uid)).move.length, 2); A.deepEqual(C.makeOp(1, c.prop, C.removeKeys(one).get(c.uid)).del, [2]); A.equal(C.copy(S), null); A.equal(C.setType(S, 'smooth').size, 0);
  const both = new Map([[a, [1]], [c, [1]]]), r = C.dragKeys(both, a, .2, 9); near(r.get(a.uid)[1].v[0], 99); near(r.get(c.uid)[1].t, 1.2); C.dragHandles(both, { curve: a, k: 1, side: 'i' }, 5, 5, 'free', false); C.splitKeys(both, .2, .04); C.flipValues(both, 'mid'); C.setField(both, 'keyValue', { rel: true, x: 3 }, .04); C.setField(both, 'leftTime', { rel: false, x: -5 }, .04);
});
test('masks and colours ease: buttons, handles, boxes, flip, and unknown speeds survive', () => {
  const T = (o, t, s = 0) => ({ o, t, it: 'L', ot: 'L', ei: [[s, 20]], eo: [[s, 20]] }), mkT = keys => C.buildCurves(80, { path: [1], chain: [], label: 'm', kind: 't', dims: 1, keys })[0];
  const c = mkT([T(0, 0), T(1, 1), T(2, 2)]), S = new Map([[c, [0, 1, 2]]]), k = C.setType(S, 'smooth').get(c.uid), op = C.makeOp(1, c.prop, k);
  A.equal(op.set.length, 3); A.ok(op.set.every(r => r.it === 'B' && r.ot === 'B' && r.v === undefined && r.ei[0][0] === 0)); near(C.valueAt(c, k, .5), 1.5); A.ok(C.valueAt(c, k, .1) < 1.05); near(C.valueAt(c, c.prop.keys, .1), 1.1);
  A.deepEqual(C.makeOp(1, c.prop, C.setType(S, 'step').get(c.uid)).set.map(r => r.ot), ['H', 'H', 'H']);
  k.forEach((x, i) => { x.o = i; }); const e = mkT(k), E = new Map([[e, [0, 1]]]), d = C.dragHandles(E, { curve: e, k: 0, side: 'o' }, 20, .2, 'free', false).get(e.uid);
  near(d[0].eo[0][1], 100 / 3 + 20); near(d[1].ei[0][1], 100 / 3 + 20); near(d[0].eo[0][0], .2 / (.01 * (100 / 3 + 20))); near(d[1].ei[0][0], d[0].eo[0][0]); A.equal(C.dragHandles(E, { curve: e, k: 0, side: 'o' }, 0, -5, 'free', false).get(e.uid)[0].eo[0][0], 0); A.equal(C.readField(e, 0, 'rightValue', .04), 0); A.equal(C.readField(e, 0, 'keyValue', .04), null); near(C.readField(e, 0, 'rightTime', .04), 25 / 3); near(C.setField(new Map([[e, [0]]]), 'rightTime', { rel: false, x: 10 }, .04).get(e.uid)[0].eo[0][1], 40);
  const m = mkT([T(0, 0, 7), T(1, 1, 7)]); m.prop.keys.forEach(x => { x.it = x.ot = 'B'; }); const l = C.dragHandles(new Map([[m, [0]]]), { curve: m, k: 0, side: 'o' }, 10, 0, 'length', false).get(m.uid); A.deepEqual(l[0].eo[0], [7, 30]); { const src = up(), r = C.pasteEasing(C.copy(new Map([[m, [0, 1]]])), new Map([[src, [0, 1]]])).get(src.uid); A.equal(r[0].ot, 'B'); near(r[0].eo[0][0] * 1 / (src.prop.keys[1].v[0] - src.prop.keys[0].v[0]) * (src.prop.keys[1].t - src.prop.keys[0].t), 7); near(C.pasteEasing(C.copy(new Map([[m, [0, 1]]])), new Map([[c, [0, 1]]])).get(c.uid)[0].eo[0][0], 7); }
  const h = mkT([T(0, 0), T(1, 1), T(2, 2)]); h.prop.keys[0].ot = 'H'; const f = C.makeOp(1, h.prop, C.flipTime(new Map([[h, [0, 1, 2]]])).get(h.uid)); A.ok(f.set.some(r => r.ot === 'H'));
  A.equal(C.dragHandles(new Map([[e, [0]], [up(), [0]]]), { curve: e, k: 0, side: 'o' }, 5, 5, 'free', false).size, 2);
});
test('continuous smooth keeps moving through middle keyframes and never overshoots', () => {
  const c = mk([key(0, 0, 0), key(1, 1, 20), key(2, 2, 90), key(3, 3, 50), key(4, 4, 40)]), k = C.setType(new Map([[c, [0, 1, 2, 3, 4]]]), 'flow').get(c.uid);
  A.ok(k.every(x => x.it === 'B' && x.ot === 'B')); A.ok(k[0].eo[0][0] > 0); A.ok(k[4].ei[0][0] < 0); A.equal(k[2].ei[0][0], 0); A.ok(k[1].ei[0][0] > 20 && k[3].eo[0][0] < -5); for (const x of k.slice(1, 4)) A.equal(x.ei[0][0], x.eo[0][0]);
  let last = -1; for (let t = 0; t <= 2; t += .02) { const v = C.valueAt(c, k, t); A.ok(v >= last - 1e-9 && v <= 90 + 1e-9); last = v; } last = 90; for (let t = 2; t <= 4; t += .02) { const v = C.valueAt(c, k, t); A.ok(v <= last + 1e-9 && v >= 40 - 1e-9); last = v; }
  const T = o => ({ o, t: o, it: 'L', ot: 'L', ei: [[0, 20]], eo: [[0, 20]] }), m = C.buildCurves(81, { path: [1], chain: [], label: 'm', kind: 't', dims: 1, keys: [T(0), T(1), T(2)] })[0]; near(C.setType(new Map([[m, [0, 1, 2]]]), 'flow').get(m.uid)[1].eo[0][0], 1);
});
test('the transform box stretches keyframes together with their handles', () => {
  const c = mk([key(0, 0, 0), key(1, 1, 10, 20, 40), key(2, 2, 60, 30, 50), key(3, 4, 0)]), S = new Map([[c, [1, 2]]]), o = C.view(c, c.prop.keys), run = (x, y, at = 1, v = 10) => { const r = C.scaleKeys(S, x, y, at, () => v, .04, 0); return Object.assign(r, { k: r.keys.get(c.uid), w: C.view(c, r.keys.get(c.uid)) }); };
  let r = run(1, 2); near(r.k[2].v[0], 110); near(r.k[1].v[0], 10); for (const k of [1, 2]) for (const s of ['i', 'o']) { near(r.w.offset(k, s).v, o.offset(k, s).v * 2); near(r.w.offset(k, s).t, o.offset(k, s).t); }
  for (const t of [1.2, 1.5, 1.9]) near(C.valueAt(c, r.k, t) - 10, 2 * (C.valueAt(c, c.prop.keys, t) - 10), 1e-4);
  r = run(1, -1); near(r.k[2].v[0], -40); near(C.valueAt(c, r.k, 1.3), 20 - C.valueAt(c, c.prop.keys, 1.3), 1e-4); A.deepEqual(c.prop.keys[2].v, [60]);
  r = run(2, 1); near(r.k[2].t, 3); near(C.valueAt(c, r.k, 1.6), C.valueAt(c, c.prop.keys, 1.3), 1e-4); near(r.w.offset(2, 'o').t, 1); near(r.w.ease(2, 'o').s, o.ease(2, 'o').s / 2); near(r.w.offset(1, 'i').t, o.offset(1, 'i').t * 2);
  r = run(-1, 1, 1.5); near(r.k[1].t, 1); near(r.k[1].v[0], 60); near(r.k[2].v[0], 10); for (const t of [1.2, 1.5, 1.8]) near(C.valueAt(c, r.k, t), C.valueAt(c, c.prop.keys, 3 - t), 1e-4);
  r = run(.0001, 1); A.equal(r.k.length, 4); near(r.k[2].t - r.k[1].t, .04); r = run(-.0001, 1, 1.52); A.equal(r.k.length, 4); near(r.k[2].t - r.k[1].t, .04); near(r.k[1].v[0], 60);
  r = run(1, 0); near(r.k[2].v[0], 10); near(r.k[2].eo[0][0], 0);
  const L = mk([key(0, 0, 0), key(1, 1, 80)], { lo: 0, hi: 100 }), q = C.scaleKeys(new Map([[L, [0, 1]]]), 1, 2, 0, () => 0, .04, 0); near(q.keys.get(L.uid)[1].v[0], 100); A.ok(q.clipped);
});
test('handles of the first and last selected key move together, also with others in between', () => {
  const c = mk([key(0, 0, 0), key(1, 1, 30), key(2, 2, 60), key(3, 3, 90)]), S = new Map([[c, [0, 3]]]), o = C.view(c, c.prop.keys);
  for (const [k, side, sign] of [[0, 'o', 1], [3, 'i', -1]]) for (const mode of ['free', 'length']) {
    const w = C.view(c, C.dragHandles(S, { curve: c, k, side }, 20, mode === 'free' ? 9 * sign : 0, mode).get(c.uid));
    near(w.ease(0, 'o').i, 100 / 3 + 20); near(w.ease(3, 'i').i, 100 / 3 + 20); near(w.offset(0, 'o').v, -w.offset(3, 'i').v); if (mode === 'free') near(w.offset(0, 'o').v, 9);
    for (const m of [1, 2]) for (const x of ['i', 'o']) near(w.ease(m, x).i, o.ease(m, x).i);
  }
  const one = C.view(c, C.dragHandles(S, { curve: c, k: 0, side: 'o' }, 20, 9, 'free', true).get(c.uid)); near(one.ease(3, 'i').i, 100 / 3);
});
test('loops repeat, add up or swing back and forth', () => {
  const c = mk([key(0, 1, 10, 0), key(1, 2, 40, 30), key(2, 3, 50, 0)]), K = c.prop.keys, at = (loop, t) => { c.prop.loop = loop; return C.loopedAt(c, K, t); }, v = t => C.valueAt(c, K, t);
  for (const x of [.1, .9, 1.3, 1.95]) {
    near(at(['', 'cycle'], 3 + x), v(1 + x), 1e-4); near(at(['', 'cycle'], 7 + x), v(1 + x), 1e-4); near(at(['', 'offset'], 3 + x), v(1 + x) + 40, 1e-4); near(at(['', 'offset'], 5 + x), v(1 + x) + 80, 1e-4);
    near(at(['', 'pingpong'], 3 + x), v(3 - x), 1e-4); near(at(['', 'pingpong'], 5 + x), v(1 + x), 1e-4); near(at(['', 'pingpong'], 7 + x), v(3 - x), 1e-4);
    near(at(['cycle', ''], 1 - x), v(3 - x), 1e-4); near(at(['offset', ''], 1 - x), v(3 - x) - 40, 1e-4); near(at(['pingpong', ''], 1 - x), v(1 + x), 1e-4); near(at(['pingpong', ''], -1 - x), v(3 - x), 1e-4);
    near(at(['', ''], 3 + x), 50); near(at(['cycle', ''], 3 + x), 50); near(at(['cycle', 'cycle'], 1 + x), v(1 + x), 1e-9);
  }
  const s = mk([key(0, 0, 0, 20), key(1, 1, 20, 20)]); s.prop.loop = ['continue', 'continue']; near(C.loopedAt(s, s.prop.keys, 3), 60); near(C.loopedAt(s, s.prop.keys, -1), -20);
});
test('a middle keyframe never lets the curve past its neighbours', () => {
  const fd = .04, again = (c, keys) => Object.assign({}, c, { prop: Object.assign({}, c.prop, { keys: keys.map((k, o) => ({ o, t: k.t, v: k.v, it: k.it, ot: k.ot, ei: k.ei, eo: k.eo, si: k.si, so: k.so })) }) });
  const good = (c, K, tag) => { // both handles in one line and within the time and value of the neighbours; the curve only goes one way and waves no more than an S
    const w = C.view(c, K), v0 = w.val(0), v1 = w.val(2), up = Math.sign(v1 - v0), D = Math.abs(v1 - v0); A.ok(C.isFitted(w, 1), tag); A.ok(w.linked(1), tag);
    if ((w.val(1) - v0) * up > 0 && (v1 - w.val(1)) * up > 0) for (const [s, n] of [['i', 0], ['o', 2]]) { const o = w.offset(1, s), g = w.seg(1, s); A.ok(Math.abs(o.t) <= g.dt + 1e-9 && Math.abs(o.v) <= Math.abs(g.dv) * 1.0002 + 1e-9, tag); }
    const S = Array.from({ length: 401 }, (_, i) => (C.valueAt(c, K, K[0].t + (K[2].t - K[0].t) * i / 400) - v0) / (v1 - v0)), top = Math.max(1, (w.val(1) - v0) / (v1 - v0)), low = Math.min(0, (w.val(1) - v0) / (v1 - v0));
    A.ok(Math.max(...S) <= top + 1e-4 && Math.min(...S) >= low - 1e-4, 'past a neighbour ' + tag); if (top === 1 && low === 0) S.forEach((x, i) => { if (i) A.ok(x >= S[i - 1] - 1e-5, 'turns back ' + tag); });
  };
  for (const [v0, v1] of [[0, 100], [50, -50]]) for (const [i0, i1] of [[33.3, 33.3], [.1, 100], [33.3, 100], [75, 100], [100, 100], [100, 20], [60, 85]]) {
    const c = mk([key(0, 0, v0, 0, i0), key(1, 2, v1, 0, i1)]), r = C.middle(new Map([[c, [0, 1]]]), fd, 0), K = r.keys.get(c.uid); A.ok(r.added && K[1].mark && K.length === 3); near(K[1].t, 1); near(K[1].v[0], C.valueAt(c, c.prop.keys, 1), 1e-6); near(K[0].eo[0][0], 0); near(K[2].ei[0][0], 0); good(c, K, 'added ' + [v0, i0, i1]);
    const m = again(c, K); for (const dT of [-.8, -.4, 0, .4, .8]) for (const f of [-.1, 0, .05, .3, .5, .8, .95, 1, 1.1]) { const R = C.dragKeys(new Map([[m, [1]]]), m, dT, v0 + f * (v1 - v0) - K[1].v[0], true).get(m.uid); near(R[1].t, 1 + dT); good(m, R, ['dragged', v0, i0, i1, dT, f].join(' ')); A.deepEqual([R[0].eo, R[2].ei], [K[0].eo, K[2].ei], 'the outer two are left alone'); }
  }
  // it adapts to its neighbours; once its own handles are changed it stays as it is
  const c = mk([key(0, 0, 0, 0), key(1, 2, 100, 0, 80)]), m = again(c, C.middle(new Map([[c, [0, 1]]]), fd, 0).keys.get(c.uid)), one = new Map([[m, [1]]]), is = r => C.isFitted(C.view(m, r.get(m.uid)), 1);
  good(m, C.dragHandles(new Map([[m, [2]]]), { curve: m, k: 2, side: 'i' }, 15, 0, 'free', false, true).get(m.uid), 'neighbour handle'); good(m, C.dragKeys(new Map([[m, [2]]]), m, .4, 60, true).get(m.uid), 'neighbour moved'); A.ok(is(C.setField(one, 'keyValue', { rel: true, x: 3 }, fd, 0)));
  const free = C.dragHandles(one, { curve: m, k: 1, side: 'o' }, -20, 0, 'free', false, true); A.ok(!is(free)); A.ok(!is(C.dragHandles(one, { curve: m, k: 1, side: 'o' }, 0, 5, 'angle', false, true))); A.ok(!is(C.setType(one, 'linear')));
  const f = again(m, free.get(m.uid)), moved = C.dragKeys(new Map([[f, [1]]]), f, .2, 5, true).get(f.uid); near(moved[1].eo[0][1], f.prop.keys[1].eo[0][1]);
  const back = C.middle(new Map([[f, [1]]]), fd, 0); A.ok(!back.added); good(f, back.keys.get(f.uid), 'fitted again'); A.equal(C.middle(new Map([[m, [0]]]), fd, 0), null); A.equal(C.middle(new Map([[mk([key(0, 0, 0), key(1, .04, 9)]), [0, 1]]]), fd, 0).keys.size, 0);
  // several curves follow in proportion; X and Y share their keyframes; joined Position stays on its path
  const d = mk([key(0, 0, 50, 0), key(1, 2, -50, 0, 80)]), n2 = again(d, C.middle(new Map([[d, [0, 1]]]), fd, 0).keys.get(d.uid)), both = C.dragKeys(new Map([[m, [1]], [n2, [1]]]), m, 0, -30, false); near(m.prop.keys[1].v[0] - both.get(m.uid)[1].v[0], 30); near(both.get(n2.uid)[1].v[0] - n2.prop.keys[1].v[0], 30);
  const xy = C.buildCurves(77, { path: [1], chain: [['T', 'T']], name: 'p', label: 'p', kind: 'n', dims: 2, keys: [0, 1].map(o => ({ o, t: o * 2, v: [o * 10, 5 - o * 5], it: 'B', ot: 'B', ei: [[0, 40], [0, 20]], eo: [[0, 40], [0, 20]] })) }), q = C.middle(new Map(xy.map(c => [c, [0, 1]])), fd, 0).keys.get(xy[0].uid); A.equal(q.length, 3); xy.forEach(c => good(c, q, c.name));
  const s = mk([0, 1].map(o => ({ o, t: o * 2, v: [o * 300, o * 400], it: 'B', ot: 'B', ei: [[0, 40]], eo: [[0, 40]], si: [0, 0], so: [0, 0] })), { kind: 's', dims: 2 }), z = C.middle(new Map([[s, [0, 1]]]), fd, 0).keys.get(s.uid); near(z[1].v[0], 150, .1); near(z[1].v[1], 200, .1); good(s, z, 'path');
});
test('a middle keyframe turns and stretches its handles for the smoothest curve, and gradually while it moves', () => {
  const fresh = (c, keys) => Object.assign({}, c, { prop: Object.assign({}, c.prop, { keys: keys.map((k, o) => ({ o, t: k.t, v: k.v, it: k.it, ot: k.ot, ei: k.ei, eo: k.eo })) }) });
  // how much the direction of the drawn curve changes in all: an S needs little, every wave and corner adds to it
  const turns = (c, K) => { let sum = 0, last = null; for (let i = 0; i < 400; i++) { const a = Math.atan2((C.valueAt(c, K, (i + 1) / 200) - C.valueAt(c, K, i / 200)) / 100, 1.4 / 400); if (last !== null) sum += Math.abs(a - last); last = a; } return sum; };
  for (const [i0, i1] of [[33, 33], [33, 100], [75, 100], [100, 100]]) {
    const c = mk([key(0, 0, 0, 0, i0), key(1, 2, 100, 0, i1)]), m = fresh(c, C.middle(new Map([[c, [0, 1]]]), .04, 0).keys.get(c.uid)), at = (t, v) => C.dragKeys(new Map([[m, [1]]]), m, t - m.prop.keys[1].t, v - m.prop.keys[1].v[0], true).get(m.uid);
    for (const [t, v] of [[1, 50], [.5, 80], [.4, 95], [1.5, 30], [1, 85], [.6, 30], [1.4, 55]]) { const K = at(t, v), x = turns(m, K); A.ok(x < 2 * Math.PI, [i0, i1, t, v, x].join()); }
    let jump = 0, where; for (const go of [x => [.3 + 1.4 * x, 50], x => [1, 2 + 96 * x], x => [.3 + 1.4 * x, 95 - 90 * x], x => [.3 + 1.4 * x, 5 + 90 * x]]) { let last = null; for (let x = 0; x <= 1; x += .01) { const K = at(...go(x)), a = Math.atan(K[1].eo[0][0] / 100 * 1.43); if (last !== null && Math.abs(a - last) > jump) { jump = Math.abs(a - last); where = go(x); } last = a; } } A.ok(jump < .6, 'jumps while dragged ' + [i0, i1, jump, where]);
  }
});
test('outer handles at their maximum make room for a middle keyframe', () => {
  const run = (a, b, t, v) => { const c = mk([Object.assign(key(0, 0, 0, 0, a), { ei: [[7, 95]] }), key(1, t, v, 0, 30), Object.assign(key(2, 2, 100, 0, b), { eo: [[3, 99]] })]); return [c, C.middle(new Map([[c, [1]]]), .04, 0).keys.get(c.uid)]; };
  for (const [t, v] of [[1, 50], [.8, 50], [1.2, 50], [1, 70], [.6, 80], [1.4, 25], [.5, 90]]) {
    const [c, K] = run(100, 100, t, v); near(K[0].eo[0][1], 85); near(K[2].ei[0][1], 85); near(K[0].eo[0][0], 0); A.deepEqual([K[0].ei, K[2].eo], [[[7, 95]], [[3, 99]]], 'their other side stays');
    // an S: it bends one way, then the other, and never back again
    let swaps = 0, side = 0; const f = x => C.valueAt(c, K, x); for (let i = 2; i < 198; i++) { const x = i / 100, q = f(x + .01) - 2 * f(x) + f(x - .01); if (Math.abs(q) < 2e-3) continue; const s = Math.sign(q); if (side && s !== side) swaps++; side = s; } A.ok(swaps <= 1, ['waves', t, v, swaps].join());
  }
  const K = run(60, 85, 1, 50)[1]; near(K[0].eo[0][1], 60); near(K[2].ei[0][1], 85);
});
test('equal handles meet halfway and mirror each other', () => {
  const run = (keys, k, x) => { const c = mk(keys, x), r = C.equalHandles(new Map([[c, [].concat(k)]])), w = r && C.view(c, r.get(c.uid)); return { c, r, w }; }, both = (w, k) => [w.offset(k, 'i'), w.offset(k, 'o')];
  let q = run([key(0, 0, 0), Object.assign(key(1, 1, 50), { ei: [[100, 10]], eo: [[20, 60]] }), key(2, 1.5, 100)], 1), [a, b] = both(q.w, 1); near(a.t, -.2); near(b.t, .2); near(a.v, -8); near(b.v, 8); A.ok(q.w.linked(1)); A.deepEqual(q.r.get(q.c.uid)[0], q.c.prop.keys[0]);
  q = run([key(0, 0, 0), Object.assign(key(1, 1, 50), { ei: [[-30, 50]], eo: [[30, 50]] }), key(2, 2, 0)], 1); [a, b] = both(q.w, 1); near(a.v, 0); near(b.v, 0); near(b.t, .5);
  q = run([key(0, 0, 0), Object.assign(key(1, 5, 50), { ei: [[10, 100]], eo: [[10, 100]] }), key(2, 5.2, 60)], [0, 1, 2]); [a, b] = both(q.w, 1); near(a.t, -.2); near(b.t, .2); near(q.w.offset(0, 'o').t, .2); near(q.w.offset(2, 'i').t, -.2); near(b.v, -a.v); near(b.v, q.w.offset(0, 'o').v); near(b.v, -q.w.offset(2, 'i').v);
  A.equal(run([key(0, 0, 0), key(1, 1, 50)], [0]).r, null); A.equal(run([key(0, 0, 0), key(1, 1, 5, 0, 30, 'L'), key(2, 2, 9)], 1).r, null);
  // one handle each: the first and last keyframe, also with others in between
  const ends = () => [Object.assign(key(0, 0, 0), { eo: [[0, 20]] }), key(1, 1, 30), Object.assign(key(2, 3, 90), { ei: [[10, 40]] })]; q = run(ends(), [0, 2]); near(q.w.offset(0, 'o').t, .5); near(q.w.offset(2, 'i').t, -.5); near(q.w.offset(0, 'o').v, 4); near(q.w.offset(2, 'i').v, -4); near(q.w.offset(1, 'i').t, -1 / 3);
  // one side curved, the other straight: the straight side gets the mirror image
  q = run([key(0, 0, 0), Object.assign(key(1, 1, 50, 20, 40), { ot: 'L' }), key(2, 3, 60)], 1); [a, b] = both(q.w, 1); A.equal(q.w.keys[1].ot, 'B'); near(a.t, -.4); near(b.t, .4); near(a.v, -8); near(b.v, 8);
  // two neighbours, each with two handles: all four get the same time and value, whatever they were
  { const keys = [key(0, 0, 0), Object.assign(key(1, 1, 20), { ei: [[10, 50]], eo: [[40, 25]] }), Object.assign(key(2, 3, 90), { ei: [[5, 80]], eo: [[0, 10]] }), key(3, 5, 100)]; q = run(keys, [1, 2]); const t = (.5 + .5 + 1.6 + .2) / 4, v = (5 + 20 + 8 + 0) / 4; for (const k of [1, 2]) { [a, b] = both(q.w, k); near(b.t, t); near(a.t, -t); near(b.v, v); near(a.v, -v); } A.deepEqual(q.r.get(q.c.uid)[0], q.c.prop.keys[0]); }
  // a peak: each side keeps its own direction, the numbers are the same
  { q = run([key(0, 0, 0, 30, 50), key(1, 1, 90, 0, 50), key(2, 2, 0, -10, 50)], [0, 2]); near(q.w.offset(0, 'o').v, 10); near(q.w.offset(2, 'i').v, 10); near(q.w.offset(0, 'o').t, .5); }
  // the same parameter on two layers shares time and value, another parameter only the time
  { const h = (s, i) => [Object.assign(key(0, 0, 0), { eo: [[s, i]] }), key(1, 1, 500)], x = mk(h(0, 20)), y = mk(h(50, 60)), z = mk(h(300, 40), { chain: [['T', 'T'], ['Z', 'Z']] }), r = C.equalHandles(new Map([[x, [0]], [y, [0]], [z, [0]]])), o = c => C.view(c, r.get(c.uid)).offset(0, 'o'); for (const c of [x, y, z]) near(o(c).t, .4); near(o(x).v, 15); near(o(y).v, 15); near(o(z).v, 120); }
});
test('align tangents makes the curve between two neighbours straight', () => {
  const c = mk([key(0, 0, 0), key(1, 1, 20, 5), key(2, 3, 100, 70), key(3, 4, 0)]), run = (ks, br, x = c) => { const r = C.alignTangents(new Map([[x, ks]]), br); return r && r.get(x.uid); };
  let k = run([2, 1]); for (let t = 1; t <= 3; t += .1) near(C.valueAt(c, k, t), 20 + 40 * (t - 1)); for (const i of [1, 2]) for (const e of ['ei', 'eo']) { near(k[i][e][0][0], 40); near(k[i][e][0][1], 100 / 3); } A.deepEqual(k[0], c.prop.keys[0]); A.deepEqual(k[3], c.prop.keys[3]);
  k = run([1, 2], true); near(k[1].eo[0][0], 40); near(k[2].ei[0][0], 40); near(k[1].ei[0][0], 5); near(k[2].eo[0][0], 70);
  const b = mk([key(0, 0, 0), Object.assign(key(1, 1, 20), { ei: [[3, 20]], eo: [[90, 20]] }), key(2, 2, 30)]); k = run([1, 2], false, b); near(k[1].ei[0][0], 3); near(k[1].eo[0][0], 10);
  A.equal(run([1]), null); A.equal(run([0, 2]), null); A.equal(run([0, 1, 2]), null); const h = mk([key(0, 0, 0, 0, 30, 'H'), key(1, 1, 5)]); A.equal(run([0, 1], false, h), null);
});
test('continuous smooth also flows through the first and last keyframe', () => {
  const flow = (keys, ks) => { const c = mk(keys); return C.setType(new Map([[c, ks || keys.map((_, i) => i)]]), 'flow').get(c.uid); }, o = (k, i) => k[i].eo[0][0], i_ = (k, i) => k[i].ei[0][0];
  let k = flow([key(0, 0, 0), key(1, 1, 50), key(2, 2, 100)]); near(o(k, 0), 50); near(i_(k, 2), 50); near(o(k, 1), 50);
  k = flow([key(0, 0, 0), key(1, 1, 80)]); near(o(k, 0), 80); near(i_(k, 1), 80); k = flow([key(0, 0, 0), key(1, 1, 80)], [0]); near(o(k, 0), 120); near(i_(k, 1), 0);
  k = flow([key(0, 0, 0), key(1, 1, 10), key(2, 2, 200)], [0, 1, 2]); A.ok(o(k, 0) >= 0 && i_(k, 2) > 190 && i_(k, 2) <= 570); k = flow([key(0, 0, 7), key(1, 1, 7), key(2, 2, 9)]); near(o(k, 0), 0);
  for (const v of [[0, 100, 110], [0, 10, 200], [0, -90, -91, -300]]) { const c = mk(v.map((x, i) => key(i, i, x))), q = C.setType(new Map([[c, v.map((_, i) => i)]]), 'flow').get(c.uid), z = v.length - 1, up = Math.sign(v[1]), d0 = v[1] - v[0], d1 = v[z] - v[z - 1]; A.ok(o(q, 0) / d0 >= .5 && i_(q, z) / d1 >= .5); let last = v[0]; for (let t = 0; t <= z; t += .01) { const x = C.valueAt(c, q, t); A.ok((x - last) * up >= -1e-6, v + ' at ' + t); last = x; } }
  k = flow([key(0, 0, 0, 0, 30, 'H'), key(1, 1, 10), key(2, 2, 60)], [1, 2]); near(o(k, 1), 50); near(i_(k, 2), 50); A.equal(k[0].ot, 'H');
});
test('time grid: levels fade with the zoom', () => {
  const f = (fps, a, b, px, i) => C.timeGrid(fps, a, b, px).levels[i].lines, near = (a, b) => A.ok(Math.abs(a - b) < .03, a + ' ' + b);
  A.deepEqual(f(24, 0, 5, 50, 0), [0, 1, 2, 3, 4, 5]); A.deepEqual(f(24, 0, 24, 50, 1), [0, 4, 8, 12, 16, 20, 24]); A.deepEqual(f(60, 0, 30, 50, 1), [0, 10, 20, 30]); A.deepEqual(f(24, -30, 50, 50, 2), [-24, 0, 24, 48]);
  A.deepEqual(f(25, 0, 50, 50, 1), [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50]); A.deepEqual(f(30, 0, 12, 50, 1), [0, 5, 10]); A.deepEqual(f(24000 / 1001, 0, 12, 50, 1), [0, 4, 8, 12]); A.deepEqual(f(4, 0, 4, 50, 1), [0, 2, 4]); A.deepEqual(f(23, 0, 46, 50, 1), [0, 23, 46]);
  const s = px => C.timeGrid(24, 0, 1000, px).levels.map(l => l.strength); near(s(12)[0], .46); near(s(12)[1], 1); near(s(24)[0], .23);
  // zooming out: never a jump, never too many lines
  let n = 0; for (let px = 100, last = null; px > .0005; px *= .97) { const q = C.timeGrid(24, 0, 1000 / px, px), k = q.levels; k.forEach(l => { n = Math.max(n, l.lines.length); }); A.ok(k.length && k[k.length - 1].strength > .3, px); A.ok(q.numbers.length <= 30 && q.numbers.length >= 1, px + ' ' + q.numbers.length); if (last) k.slice().reverse().forEach((l, i) => { const o = last.slice().reverse()[i]; if (o && l.strength < 1) A.ok(Math.abs(o.strength - l.strength) < .02, px); }); last = k; if (last.length < k.length) last = null; }
  A.ok(n < 170, n); A.deepEqual(C.timeGrid(24, 0, 24, 12).numbers.map(x => x[0]), [0, 4, 8, 12, 16, 20, 24]);
  // numbers fade in and out as well
  for (const fps of [24, 25, 30, 60]) for (let px = 60, last = null; px > .002; px *= .997) { const now = new Map(C.timeGrid(fps, 0, 1000 / px, px).numbers); if (last) for (const f of new Set([...now.keys(), ...last.keys()])) if (f < 900 / px) A.ok(Math.abs((now.get(f) || 0) - (last.get(f) || 0)) < .15, fps + ' frame ' + f + ' at ' + px); last = now; }
});
test('value grid: lines and numbers fade with the zoom', () => {
  const q = C.valueGrid(0, 100, 4); A.deepEqual(q.numbers.map(x => x[0]).filter((_, i) => i < 3), [0, 10, 20]); A.ok(q.levels.some(l => l.lines.length === 11)); A.ok(q.levels.every((l, i, a) => !i || l.strength >= a[i - 1].strength));
  // no line and no number ever comes or goes at more than a trace
  const at = px => { const g = C.valueGrid(-60, 60, px), lines = new Map(), nums = new Map(g.numbers.map(([v, a]) => [v, a])); g.levels.forEach(l => l.lines.forEach(v => lines.set(v, l.strength))); return [lines, nums]; };
  for (let px = 400, last = null; px > .8; px *= .995) { const now = at(px); if (last) [.03, .15].forEach((most, i) => { for (const v of new Set([...now[i].keys(), ...last[i].keys()])) A.ok(Math.abs((now[i].get(v) || 0) - (last[i].get(v) || 0)) < most, (i ? 'number ' : 'line ') + v + ' at ' + px); }); last = now; }
  for (const px of [1e-7, 1e6]) { const g = C.valueGrid(-200 / px, 200 / px, px); A.ok(g.numbers.length >= 3 && g.numbers.length < 15 && g.levels.every(l => l.lines.length < 60), px); }
});
test('filter finds parameters by word, in any order, with commas for more', () => {
  const m = (f, ...n) => n.filter(x => C.nameMatches(x, f)), all = ['X Position', 'Y Position', 'Scale', 'Rotation', 'X Rotation', 'Opacity', 'Mask 1 > Mask Path', 'Gaussian Blur > Exposure'];
  A.deepEqual(m('', ...all), all); A.deepEqual(m(' , ', ...all), all); A.deepEqual(m('x', ...all), ['X Position', 'X Rotation']); A.deepEqual(m('pos x', ...all), ['X Position']); A.deepEqual(m('ROT', ...all), ['Rotation', 'X Rotation']);
  A.deepEqual(m('scale, mask', ...all), ['Scale', 'Mask 1 > Mask Path']); A.deepEqual(m('zzz', ...all), []); A.deepEqual(m('posição', 'Posição X', 'Escala'), ['Posição X']);
});
test('presets: easing goes onto any size and length, and comes back the same', () => {
  const c = mk([key(0, 0, 10, 20, 70), key(1, 1, 90, -5, 55)]), P = C.presetFrom(new Map([[c, [0, 1]]])), d = mk([key(0, 2, 50), key(1, 6, -150), key(2, 8, 30)]);
  A.ok(C.goodPreset({ name: 'a', keys: P.keys })); A.ok(!C.goodPreset({ name: 'a', keys: [{}] })); A.ok(!C.goodPreset(null));
  const r = C.applyPreset(P, new Map([[d, [0, 1, 2]]]), .04, 0), k = r.keys.get(d.uid); A.equal(r.done, 2); A.equal(k.length, 3);
  for (let u = 0; u <= 1; u += .1) { const f = (C.valueAt(c, c.prop.keys, u) - 10) / 80; near(C.valueAt(d, k, 2 + 4 * u), 50 - 200 * f, 1e-4); near(C.valueAt(d, k, 6 + 2 * u), -150 + 180 * f, 1e-4); }
  A.equal(C.presetFrom(new Map([[c, [0]]])), null); A.ok(C.presetFrom(new Map([[d, [0, 2]]])).gap); A.ok(C.presetFrom(new Map([[mk([key(0, 0, 5), key(1, 1, 5)]), [0, 1]]])).flat);
});
test('presets with keyframes in between: added, replaced, blocked, too short, limits, one direction of several', () => {
  const src = mk([key(0, 0, 0), key(1, .4, 110, 0, 60), key(2, 1, 100, 0, 20)]), P = C.presetFrom(new Map([[src, [0, 1, 2]]])), d = mk([key(0, 1, 0), key(1, 3, -50)]);
  const r = C.applyPreset(P, new Map([[d, [0, 1]]]), .04, 0), k = r.keys.get(d.uid); A.equal(k.length, 3); near(k[1].t, 1.8); near(k[1].v[0], -55); for (let u = 0; u <= 1; u += .1) near(C.valueAt(d, k, 1 + 2 * u), -.5 * C.valueAt(src, src.prop.keys, u), 1e-4); A.deepEqual(r.picked.get(d.id).length, 3);
  const op = C.makeOp(1, d.prop, k); A.equal(op.add.length, 1); A.equal(op.del.length, 0);
  // trying it on what is already there replaces the ones in between
  const e = mk(k.map((x, o) => ({ o, t: x.t, v: x.v, it: x.it, ot: x.ot, ei: x.ei, eo: x.eo }))), again = C.applyPreset(P, new Map([[e, [0, 1, 2]]]), .04, 0).keys.get(e.uid); A.equal(again.length, 3); for (let t = 1; t <= 3; t += .1) near(C.valueAt(e, again, t), C.valueAt(e, e.prop.keys, t), 1e-4); A.equal(C.makeOp(1, e.prop, again).del.length, 1);
  A.equal(C.applyPreset(P, new Map([[e, [0, 2]]]), .04, 0).blocked, 1); A.equal(C.applyPreset(P, new Map([[mk([key(0, 0, 0), key(1, .04, 9)]), [0, 1]]]), .04, 0).short, 1);
  const o = mk([key(0, 0, 0), key(1, 1, 100)], { lo: 0, hi: 100 }); A.ok(C.applyPreset(P, new Map([[o, [0, 1]]]), .04, 0).clipped);
  // Y is not selected: it keeps its curve
  const kk = (o, t, a, b) => ({ o, t, v: [a, b], it: 'B', ot: 'B', ei: [[0, 40], [0, 70]], eo: [[0, 40], [0, 70]] }), xy = C.buildCurves(99, { path: [1], chain: [['T', 'T'], ['S', 'S']], name: 's', label: 's', kind: 'n', dims: 2, keys: [kk(0, 0, 0, 10), kk(1, 1, 50, 90)] });
  if (xy.length > 1) { const m = C.applyPreset(P, new Map([[xy[0], [0, 1]]]), .04, 0).keys.get(xy[0].uid); for (let t = 0; t <= 1; t += .1) { near(C.valueAt(xy[1], m, t), C.valueAt(xy[1], xy[1].prop.keys, t), .02); near(C.valueAt(xy[0], m, t), .5 * C.valueAt(src, src.prop.keys, t), 1e-3); } const both = C.applyPreset(P, new Map([[xy[0], [0, 1]], [xy[1], [0, 1]]]), .04, 0).keys.get(xy[0].uid); A.equal(both.length, 3); near(both[1].v[1], 98); }
});
test('presets with a single keyframe: both of its own handles, or the whole shape on the move to the next one', () => {
  const src = mk([key(0, 0, 0, 0, 70), key(1, 1, 10, 0, 60)]); src.prop.keys[0].eo[0] = [2, 70]; src.prop.keys[1].ei[0] = [4, 60]; const two = C.presetFrom(new Map([[src, [0, 1]]])), three = C.presetFrom(new Map([[mk([key(0, 0, 0), key(1, .5, 12), key(2, 1, 10)]), [0, 1, 2]]]));
  const d = mk([key(0, 0, 0), key(1, 1, 50), key(2, 3, 20), key(3, 4, 60)]), was = d.prop.keys, go = (P, ks) => C.applyPreset(P, new Map([[d, ks]]), .04, 0).keys.get(d.uid);
  let k = go(two, [1]); near(k[1].eo[0][1], 70); near(k[1].eo[0][0], .2 * -15); near(k[1].ei[0][1], 60); near(k[1].ei[0][0], .4 * 50); [0, 2, 3].forEach(n => { A.deepEqual(k[n].ei, was[n].ei); A.deepEqual(k[n].eo, was[n].eo); });
  k = go(two, [0]); near(k[0].eo[0][1], 70); A.deepEqual(k[1].ei, was[1].ei); k = go(two, [3]); near(k[3].ei[0][1], 60); A.deepEqual(k[2].eo, was[2].eo);
  k = go(two, [0, 2]); near(k[0].eo[0][1], 70); near(k[2].ei[0][1], 60); near(k[2].eo[0][1], 70); A.deepEqual(k[1].ei, was[1].ei); // apart from each other: each on its own
  for (const [one, pair] of [[0, [0, 1]], [1, [1, 2]], [3, [2, 3]]]) A.deepEqual(go(three, [one]), go(three, pair));
  const alone = mk([key(0, 0, 5)]); for (const P of [two, three]) A.equal(C.applyPreset(P, new Map([[alone, [0]]]), .04, 0).done, 0);
});
test('influence: read in percent, set at the same speed, on every selected keyframe, within the limits', () => {
  const c = mk([key(0, 0, 0, 40, 50), key(1, 1, 90, 10, 70), key(2, 3, 0, 10, 30)]), d = mk([key(0, 0, 0, 5, 20), key(1, 2, 9, 5, 20)]), S = new Map([[c, [0, 1, 2]], [d, [0, 1]]]);
  A.equal(C.readField(c, 0, 'leftInfluence', .04), null); near(C.readField(c, 0, 'rightInfluence', .04), 50); near(C.readField(c, 1, 'leftInfluence', .04), 70);
  const r = C.setField(S, 'rightInfluence', C.parseEntry('65'), .04, 0), k = r.get(c.uid), q = r.get(d.uid); near(k[0].eo[0][1], 65); near(k[0].eo[0][0], 40); near(k[1].eo[0][1], 65); near(k[1].ei[0][1], 70); near(k[1].ei[0][0], 10); near(q[0].eo[0][1], 65); near(q[0].eo[0][0], 5); near(q[1].ei[0][1], 20);
  near(C.setField(S, 'leftInfluence', C.parseEntry('+=5'), .04, 0).get(c.uid)[1].ei[0][1], 75); near(C.setField(S, 'leftInfluence', C.parseEntry('400'), .04, 0).get(c.uid)[1].ei[0][1], 100); A.ok(C.setField(S, 'leftInfluence', C.parseEntry('-3'), .04, 0).get(c.uid)[1].ei[0][1] > 0);
});
test('mirrored values: curves going down get the opposite, handles too, and all of them down is just normal', () => {
  const u = mk([key(0, 0, 10, 5), key(1, 1, 90, 5)]), d = mk([key(0, 0, 80, -5), key(1, 1, 20, -5)]), S = new Map([[u, [0, 1]], [d, [0, 1]]]), go = (f, sel, x = 4, mirror = true) => C.setField(sel, f, { rel: true, x, mirror }, .04, 0), v = (r, c, k) => r.get(c.uid)[k].v[0], h = (r, c, k, s) => C.view(c, r.get(c.uid)).offset(k, s).v, h0 = (c, k, s) => C.view(c, c.prop.keys).offset(k, s).v;
  let r = go('keyValue', S); near(v(r, u, 1), 94); near(v(r, u, 0), 14); near(v(r, d, 1), 16); near(v(r, d, 0), 76); r = go('keyValue', S, 4, false); near(v(r, d, 1), 24);
  r = go('keyValue', new Map([[d, [0, 1]]])); near(v(r, d, 1), 24);
  r = go('rightValue', S); near(h(r, u, 0, 'o') - h0(u, 0, 'o'), 4); near(h(r, d, 0, 'o') - h0(d, 0, 'o'), -4); r = go('leftValue', S, -4); near(h(r, u, 1, 'i') - h0(u, 1, 'i'), -4); near(h(r, d, 1, 'i') - h0(d, 1, 'i'), 4);
  r = go('keyTime', S, 5); near(r.get(d.uid)[1].t, 1.2); r = go('leftInfluence', S, 5); near(r.get(d.uid)[1].ei[0][1], r.get(u.uid)[1].ei[0][1]);
  const one = go('keyValue', new Map([[u, [1]], [d, [1]]])); near(v(one, u, 1), 94); near(v(one, d, 1), 16);
});
test('stagger: each group a step later than the one before, handles and distances kept, an unselected key stays', () => {
  const a = mk([key(0, 0, 0), key(1, 1, 50)]), b = mk([key(0, 0, 0), key(1, 1, 50), key(2, 3, 9)]); b.uid = 'b'; b.id = 'b'; b.prop.keys.forEach(k => { k.eo = [[3, 40]]; k.ei = [[3, 40]]; });
  const r = C.stagger(new Map([[a, [0, 1]], [b, [0, 1]]]), c => c === b ? 2 : 0, .08); near(r.get(a.uid)[1].t, 1); const k = r.get('b'); near(k[0].t, .16); near(k[1].t, 1.16); near(k[2].t, 3); near(k[0].eo[0][1], 40); near(k[0].eo[0][0], 3);
});
test('retime: lines squeeze one side and stretch the other, smooth stays smooth, never two keyframes on one frame', () => {
  const ks = [key(0, 0, 0), key(1, 1, 50), key(2, 2, 80), key(3, 4, 100), key(4, 6, 0)]; ks.forEach(k => { k.it = k.ot = 'B'; k.ei = [[40, 30]]; k.eo = [[40, 60]]; }); ks[3].eo = [[10, 50]]; const c = mk(ks), sel = new Map([[c, [0, 1, 2, 3]]]);
  const k = C.retimeKeys(sel, [0, 2, 4], [0, 1, 4], .04, 0).get(c.uid); [0, .52, 1, 4, 6].forEach((t, i) => near(k[i].t, t, .021)); A.deepEqual(k.map(q => q.v[0]), [0, 50, 80, 100, 0]);
  near(k[2].ei[0][0], k[2].eo[0][0]); near(k[2].ei[0][1], 30); near(k[2].eo[0][1], 60); A.ok(k[2].ei[0][0] > 40 && k[2].ei[0][0] < 90); near(k[3].ei[0][0], 40 * 2 / 3); near(k[3].eo[0][0], 10); A.deepEqual(k[4], c.prop.keys[4]);
  const room = C.retimeRoom(sel, [0, 2, 4], 1, .04); near(room[0], .08); near(room[1], 3.96); const e = C.retimeKeys(sel, [0, 2, 4], [0, .08, 4], .04, 0).get(c.uid); A.equal(e.length, 5); [0, .04, .08].forEach((t, i) => near(e[i].t, t)); A.equal(C.retimeRoom(sel, [0, 4], 0, .04)[0], -Infinity);
});
test('break: the handles look the same but no longer move together, smooth and equal handles join them again', () => {
  const ks = [key(0, 0, 0), key(1, 1, 50), key(2, 2, 100)]; ks.forEach(k => { k.it = k.ot = 'B'; k.ei = [[40, 30]]; k.eo = [[40, 30]]; }); const c = mk(ks), sel = new Map([[c, [1]]]), after = (c, k) => { const q = mk(k); return q; };
  const w0 = C.view(c, c.prop.keys); A.ok(w0.linked(1)); const k = C.breakTangents(sel).get(c.uid), b = after(c, k), w = C.view(b, b.prop.keys); A.equal(w.linked(1), false); near(k[1].eo[0][0], 40, .05); near(k[1].ei[0][0], 40); A.equal(k[1].v[0], 50);
  A.equal(C.breakTangents(new Map([[b, [1]]])), null, 'already broken');
  for (const m of [undefined, 'length', 'angle']) { const g = { curve: b, k: 1, side: 'o' }, r = C.dragHandles(new Map([[b, [1]]]), g, 10, 20, m, false, true).get(b.uid); A.deepEqual(r[1].ei, b.prop.keys[1].ei, String(m)); A.notDeepEqual(r[1].eo, b.prop.keys[1].eo); }
  A.equal(C.broken(sel), false); A.equal(C.broken(new Map([[b, [1]]])), true); A.equal(C.broken(new Map([[b, [1, 2]]])), true, 'the last one has one handle only'); A.equal(C.joinTangents(sel), null);
  b.prop.keys[1].eo = [[80, 55]]; const j = C.joinTangents(new Map([[b, [1]]])).get(b.uid); near(j[1].ei[0][0], 60); near(j[1].eo[0][0], 60); near(j[1].ei[0][1], 30); near(j[1].eo[0][1], 55);
  const e = C.equalHandles(new Map([[b, [1]]])).get(b.uid), q = after(b, e); A.ok(C.view(q, q.prop.keys).linked(1));
  const f = [key(0, 0, 0), key(1, 1, 50), key(2, 2, 0)]; f.forEach(k => { k.it = k.ot = 'B'; k.ei = [[0, 33]]; k.eo = [[0, 33]]; }); const z = mk(f), y = after(z, C.breakTangents(new Map([[z, [1]]])).get(z.uid)); A.equal(C.view(y, y.prop.keys).linked(1), false, 'flat as well');
});
test('the transform box squeezes keyframes of different curves onto one frame, and no curve holds the others back', () => {
  const one = (id, t, extra = []) => { const ks = [key(0, t, 10), ...extra]; ks.forEach(k => { k.it = k.ot = 'B'; k.ei = [[20, 40]]; k.eo = [[20, 40]]; }); const c = mk(ks); c.uid = c.id = id; return c; }, a = one('a', 1), b = one('b', 1.4), c = one('c', 2);
  const S = new Map([[a, [0]], [b, [0]], [c, [0]]]), run = (sx, at, sel = S) => C.scaleKeys(sel, sx, 1, at, () => 0, .04, 0), t = r => ['a', 'b', 'c'].map(u => +r.keys.get(u)[0].t.toFixed(3));
  A.deepEqual(t(run(.5, 1)), [1, 1.2, 1.52]); let r = run(0, 1); A.deepEqual(t(r), [1, 1, 1]); near(r.sx, 0); A.deepEqual(t(run(0, 2)), [2, 2, 2]); A.deepEqual(t(run(-.5, 1)), [1, .8, .52]);
  for (const u of ['a', 'b', 'c']) A.deepEqual([r.keys.get(u)[0].ei[0], r.keys.get(u)[0].eo[0]], [[20, 40], [20, 40]], 'a keyframe on its own only moves');
  // one curve with two keyframes on neighbouring frames, and one with three
  const d = one('d', 1.4, [key(1, 1.44, 20)]), e = one('e', 1, [key(1, 1.5, 20), key(2, 2, 30)]), M = new Map([[a, [0]], [c, [0]], [d, [0, 1]], [e, [0, 1, 2]]]); r = run(1e-4, 1, M); A.equal(r.merged, 0);
  near(r.keys.get('c')[0].t, 1); [1, 1.04].forEach((x, i) => near(r.keys.get('d')[i].t, x)); [1, 1.04, 1.08].forEach((x, i) => near(r.keys.get('e')[i].t, x)); r.keys.get('e').forEach((k, i) => A.equal(k.v[0], [10, 20, 30][i])); r.keys.forEach(l => l.forEach(k => { A.ok(isFinite(k.ei[0][0]) && isFinite(k.eo[0][0])); A.ok(k.ei[0][1] > 0 && k.eo[0][1] <= 100); }));
  r = run(1e-4, 2, M); [1.92, 1.96, 2].forEach((x, i) => near(r.keys.get('e')[i].t, x)); [1.96, 2].forEach((x, i) => near(r.keys.get('d')[i].t, x, 1e-6)); r = run(.5, 1, M); near(r.keys.get('c')[0].t, 1.52); near(r.keys.get('d')[1].t - r.keys.get('d')[0].t, .04);
  // all the way: each curve keeps one, the one closest to the side being pulled, with its value and handles
  for (const [at, ev, dv] of [[1, 30, 20], [2, 10, 10]]) { r = run(0, at, M); A.equal(r.merged, 3); for (const u of ['a', 'c', 'd', 'e']) { const l = r.keys.get(u); A.equal(l.length, 1, u); near(l[0].t, at); } A.equal(r.keys.get('e')[0].v[0], ev); A.equal(r.keys.get('d')[0].v[0], dv); near(r.keys.get('e')[0].ei[0][0], 20); near(r.keys.get('e')[0].eo[0][0], 20); }
  const F = 1001 / 30000, g = one('g', 17 * F), h = one('h', 40 * F, [key(1, 41 * F, 5), key(2, 60 * F, 5)]); r = C.scaleKeys(new Map([[g, [0]], [h, [0, 1]]]), 0, 1, 41 * F, () => 0, F, 0); near(r.keys.get('g')[0].t, 41 * F); A.deepEqual(r.keys.get('h').map(k => Math.round(k.t / F)), [41, 60]);
});

test('unused keyframes: only those that change nothing', () => {
  const K = (o, t, v, i, u) => ({ o, t, v: [v], ei: i || [[0, 33]], eo: u || i || [[0, 33]], it: 'B', ot: 'B', ac: false }), L = (o, t, v) => Object.assign(K(o, t, v), { it: 'L', ot: 'L' }), H = (o, t, v) => Object.assign(K(o, t, v), { it: 'H', ot: 'H' });
  const run = (keys, more = {}) => C.unusedKeys(C.buildCurves(1, Object.assign({ path: [1], label: 'A', kind: 'n', dims: keys[0].v.length, keys }, more)), .04);
  A.deepEqual(run([K(0, 0, 0), K(1, 1, 50), K(2, 2, 50), K(3, 3, 50), K(4, 4, 0)]), [2]); // the middle of a level stretch
  A.deepEqual(run([K(0, 0, 5), K(1, 1, 5), K(2, 2, 9), K(3, 3, 9)]), [0, 3]); // level before the first and after the last move
  A.deepEqual(run([K(0, 0, 5), K(1, 1, 5), K(2, 2, 5)]), [0, 1]); // nothing moves at all: one stays
  A.deepEqual(run([L(0, 0, 0), L(1, 1, 10), L(2, 2, 20), L(3, 3, 25)]), [1]); // on a straight line
  A.deepEqual(run([K(0, 0, 0), K(1, 1, 10), K(2, 2, 20)]), []); // eases in the middle, so it counts
  A.deepEqual(run([K(0, 0, 0), K(1, 1, 5, [[8, 33]]), K(2, 2, 5, [[-8, 33]]), K(3, 3, 0)]), []); // a bump between equal values
  A.deepEqual(run([H(0, 0, 1), H(1, 1, 1), H(2, 2, 4)]), [0]);
  A.deepEqual(run([K(0, 0, 5), K(1, 1, 5), K(2, 2, 9), K(3, 3, 9)], { loop: ['', 'cycle'] }), []); // a loop needs its ends
  A.deepEqual(run([K(0, 0, 5)]), []);
  const two = [[0, 0], [5, 0], [5, 0], [5, 9]].map((v, i) => ({ o: i, t: i, v, ei: [[0, 33], [0, 33]], eo: [[0, 33], [0, 33]], it: 'B', ot: 'B' })); A.deepEqual(run(two), []); // y still needs the third, x the second
  const path = l => l.map((v, i) => ({ o: i, t: i, v, ei: [[0, 33]], eo: [[0, 33]], it: 'B', ot: 'B', si: [0, 0], so: [0, 0] })); A.deepEqual(run(path([[0, 0], [9, 0], [9, 0], [9, 0], [9, 9]]), { kind: 's' }), [2]); A.deepEqual(run(path([[0, 0], [5, 5], [9, 9]]), { kind: 's' }), []);
  A.equal(C.withoutKeys({ keys: [K(0, 0, 0), K(1, 1, 50), K(2, 2, 50)] }, [1]).map(k => k.o).join(), '0,2');
});
test('whole numbers only while Ctrl is held', () => {
  const c = mk([key(0, 0, 0), key(1, 1, 45.37, 30, 33.33), key(2, 2, 100)]), S = new Map([[c, [1]]]);
  for (const x of [1, -1, 7]) for (const f of ['keyValue', 'rightInfluence', 'leftInfluence', 'rightTime', 'leftTime', 'rightValue']) {
    const r = C.setField(S, f, { rel: true, x, whole: true }, 1 / 25, 0), v = C.readField(Object.assign({}, c, { prop: Object.assign({}, c.prop, { keys: r.get(c.uid) }) }), 1, f, 1 / 25, 0); near(v, Math.round(v), 1e-6); }
  near(C.setField(S, 'keyValue', { rel: true, x: 1, whole: true }, 1 / 25, 0).get(c.uid)[1].v[0], 46); near(C.setField(S, 'keyValue', { rel: true, x: 1 }, 1 / 25, 0).get(c.uid)[1].v[0], 46.37);
});
test('values onto another parameter', () => {
  // several: one after the other; one number fills both sides of a linked parameter; the parameter itself goes first
  const P = (n, v, x) => mk(v.map((q, i) => key(i, i, q)), Object.assign({ chain: [[n, n], ['Z', 'Z']] }, x)), a = P('A', [180, 90]), b = P('B', [7, 8]), x = P('X', [1, 2, 3]), y = P('Y', [4, 5]), two = C.copy(new Map([[a, [0, 1]], [b, [0, 1]]])), one = C.copy(new Map([[a, [0, 1]]])), to = (cl, m, rel) => { const S = new Map(m), r = C.pasteValues(cl, S, rel); return m.map(([c]) => r.get(c.uid).map(k => k.v[0])); };
  two.items.forEach(i => { i.layer = 'L'; }); two.layers = ['L']; one.items.forEach(i => { i.layer = 'L'; }); one.layers = ['L'];
  x.layer = y.layer = 'M'; A.deepEqual(to(two, [[x, [0, 1, 2]], [y, [0, 1]]], false), [[180, 90, 180], [7, 8]]); A.deepEqual(to(one, [[x, [0, 1]], [y, [0, 1]]], false), [[180, 90, 3], [180, 90]]); A.deepEqual(to(one, [[x, [0, 1]]], true), [[1, -89, 3]]);
});

test('retiming on whole frames never drops a keyframe that stood between frames', () => {
  const key = (t, v, o) => ({ t, v: [v], o, it: 'L', ot: 'L', ei: [[0, 16.7]], eo: [[0, 16.7]] }), prop = { path: [1], dims: 1, kind: 'n', label: 'x', keys: [key(0, 0, 0), key(.4, 1, 1), key(.41, 2, 2), key(1, 3, 3)] }, c = C.buildCurves(1, prop)[0];
  const out = C.retimeKeys(new Map([[c, [0, 1, 2, 3]]]), [0, 1], [0, .8], .04, 0).get(c.uid); A.equal(out.length, 4); A.ok(out[1].t < out[2].t); A.ok(Math.abs(out[3].t - .8) < 1e-9);
});

test('retime ripples: the start and end lines push the keyframes outside', () => {
  const key = (t, o) => ({ t, v: [t * 10], o, it: 'L', ot: 'L', ei: [[0, 16.7]], eo: [[0, 16.7]] }), prop = { path: [1], dims: 1, kind: 'n', label: 'x', keys: [0, 1, 2, 3, 4].map(key) }, c = C.buildCurves(1, prop)[0], sel = new Map([[c, [1, 2]]]);
  const t = (from, to) => C.retimeKeys(sel, from, to, .04, 0).get(c.uid).map(k => +k.t.toFixed(3));
  A.deepEqual(t([1, 2], [1, 2.4]), [0, 1, 2.4, 3.4, 4.4]); A.deepEqual(t([1, 2], [1, 1.2]), [0, 1, 1.2, 2.2, 3.2]); A.deepEqual(t([1, 2], [.6, 2]), [-.4, .6, 2, 3, 4]); A.deepEqual(t([1, 1.52, 2], [1, 1.8, 2]), [0, 1, 2, 3, 4]);
});

test('snap to frames: the closest frame, never two on one, never past another keyframe', () => {
  const key = (t, o) => ({ t, v: [o], o, it: 'L', ot: 'L', ei: [[0, 16.7]], eo: [[0, 16.7]] }), run = (fs, pick, start = 0) => { const prop = { path: [1], dims: 1, kind: 'n', label: 'x', keys: fs.map((f, o) => key(f * .04 - start, o)) }, c = C.buildCurves(1, prop)[0], r = C.toFrames(new Map([[c, pick]]), .04, start); return [r.keys && r.keys.get(c.uid).map(k => +((k.t + start) / .04).toFixed(3)), r.moved, r.stuck]; };
  A.deepEqual(run([0, 4.4, 9.6, 20.3], [0, 1, 2]), [[0, 4, 10, 20.3], 2, 0]); A.deepEqual(run([0, 5, 8], [0, 1, 2]), [null, 0, 0]);
  A.deepEqual(run([0, 4.9, 5.1, 5.2, 9], [1, 2, 3]), [[0, 5, 6, 7, 9], 3, 0]); A.deepEqual(run([4.8, 5, 8], [0]), [[4, 5, 8], 1, 0]); A.deepEqual(run([5, 5.3, 6], [1]), [null, 0, 1]);
  A.deepEqual(run([5.3, 5.4], [0, 1]), [[5, 6], 2, 0]); A.deepEqual(run([0, 4.4, 8.7], [1, 2], .5), [[0, 4, 9], 2, 0]);
});

test('align to a time: the first of every parameter goes there, the rest keep their distance', () => {
  const mk = (id, ts) => C.buildCurves(id, { path: [1], dims: 1, kind: 'n', label: 'x', keys: ts.map((t, o) => ({ t, v: [o], o, it: 'L', ot: 'L', ei: [[0, 16.7]], eo: [[0, 16.7]] })) })[0], a = mk(1, [0, 1, 2]), b = mk(2, [.5, 3]);
  const r = C.alignTo(new Map([[a, [1, 2]], [b, [0]]]), 1.4); const t = c => r.get(c.uid).map(k => +k.t.toFixed(3)); A.deepEqual(t(a), [0, 1.4, 2.4]); A.deepEqual(t(b), [1.4, 3]); A.equal(C.alignTo(new Map([[a, [1]]]), 1), null);
});

test('stagger in value: every group further by the same amount, times stay, limits hold', () => {
  const mk = (id, vs, max) => C.buildCurves(id, { path: [1], dims: 1, kind: 'n', label: 'x', max, keys: vs.map((v, o) => ({ t: o, v: [v], o, it: 'L', ot: 'L', ei: [[0, 16.7]], eo: [[0, 16.7]] })) })[0], l = [mk(1, [0, 10]), mk(2, [5, 5]), mk(3, [1, 2])], sel = new Map([[l[0], [0, 1]], [l[1], [0, 1]], [l[2], [1]]]);
  const r = C.staggerValues(sel, c => l.indexOf(c), 4); A.deepEqual(l.map(c => r.keys.get(c.uid).map(k => k.v[0])), [[0, 10], [9, 9], [1, 10]]); A.deepEqual(r.keys.get(l[1].uid).map(k => k.t), [0, 1]); A.equal(r.clipped, false);
});
