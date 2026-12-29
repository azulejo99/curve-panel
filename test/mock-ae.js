// A stand-in for After Effects: enough of its scripting model to run the real host.jsx in a browser.
(() => {
  const raf = window.requestAnimationFrame.bind(window), held = []; window.requestAnimationFrame = f => window.stall ? held.push(f) : raf(f); // lets a test freeze screen updates
  window.release = () => { window.stall = false; held.splice(0).forEach(f => raf(f)); };
  const en = (...n) => Object.fromEntries(n.map((x, i) => [x, 6000 + i]));
  window.KeyframeInterpolationType = en('LINEAR', 'BEZIER', 'HOLD'); const K = KeyframeInterpolationType;
  window.PropertyType = en('PROPERTY', 'INDEXED_GROUP', 'NAMED_GROUP');
  window.PropertyValueType = en('NO_VALUE', 'ThreeD_SPATIAL', 'ThreeD', 'TwoD_SPATIAL', 'TwoD', 'OneD', 'COLOR', 'SHAPE', 'CUSTOM_VALUE', 'TEXT_DOCUMENT');
  window.KeyframeEase = class { constructor(s, i) { if (!(i >= .1 && i <= 100) || !isFinite(s)) throw new Error('bad ease ' + s + ' ' + i); this.speed = s; this.influence = i; } };
  let rev = 1, id = 1, group = null; window.undo = []; window.hidden = { SHAPE: 731.25, COLOR: .0375 };
  const need = c => { if (!c) throw new Error('index out of range'); };
  class Prop {
    constructor(name, type, keys, x = {}) { Object.assign(this, { name, matchName: name, propertyType: PropertyType.PROPERTY, propertyValueType: PropertyValueType[type], isSeparationLeader: false, isSeparationFollower: false, hasMin: false, hasMax: false }, x); this.k = []; this.type = type; this.canVaryOverTime = true; this.rest = /3|Three/.test(type) ? [500, 0, 0] : /Two/.test(type) ? [0, 0] : 5; keys.forEach(([t, v]) => this.setValueAtTime(t, v)); }
    get n() { return /SPATIAL/.test(this.type) || ['OneD', 'SHAPE', 'COLOR', 'TEXT_DOCUMENT'].includes(this.type) ? 1 : this.type === 'TwoD' ? 2 : 3; }
    e() { return Array.from({ length: this.n }, () => new KeyframeEase(0, 100 / 6)); }
    g(k) { const x = this.k[k - 1]; need(x); return x; }
    isInterpolationTypeValid(t) { return this.type !== 'TEXT_DOCUMENT' || t === K.HOLD; }
    get canSetExpression() { return true; } get expression() { return this.x || ''; } set expression(v) { this.x = v; this.expressionEnabled = !!v; rev++; }
    get expressionError() { return /loop/.test(this.expression) && ['SHAPE', 'TEXT_DOCUMENT'].includes(this.type) ? 'cannot loop' : ''; }
    get numKeys() { return this.k.length; }
    keyTime(k) { return this.g(k).t; } keyValue(k) { return this.g(k).v; }
    keyInInterpolationType(k) { return this.g(k).it; } keyOutInterpolationType(k) { return this.g(k).ot; }
    keyInTemporalEase(k) { return this.g(k).ei; } keyOutTemporalEase(k) { return this.g(k).eo; }
    keyInSpatialTangent(k) { return this.g(k).si; } keyOutSpatialTangent(k) { return this.g(k).so; }
    keySpatialContinuous() { return false; } keySpatialAutoBezier() { return false; } keyRoving() { return false; } keyLabel() { return 0; }
    setLabelAtKey() {} setSpatialAutoBezierAtKey() {} setSpatialContinuousAtKey() {} setTemporalAutoBezierAtKey() {} setTemporalContinuousAtKey() {}
    setSpatialTangentsAtKey(k, a, b) { Object.assign(this.g(k), { si: a, so: b }); }
    get propertyIndex() { return this.parentProperty.kids.indexOf(this) + 1; }
    get dimensionsSeparated() { return !!this.sep; }
    set dimensionsSeparated(on) { this.sep = on; this.fol = ['X', 'Y', 'Z'].map((n, d) => { const f = new Prop(n + ' Position', 'OneD', this.k.map(k => [k.t, k.v[d]]), { isSeparationFollower: true, separationLeader: this }); f.parentProperty = this.parentProperty; this.parentProperty.kids.push(f); return f; }); rev++; }
    getSeparationFollower(d) { return this.fol[d]; }
    keyTemporalAutoBezier() { return false; }
    valueAtTime(t) { if (!this.k.length) return this.rest;
      const n = this.k.findIndex(x => x.t > t) - 1; // masks and colours really ease here, with speed in a hidden unit (window.hidden)
      if (['SHAPE', 'COLOR'].includes(this.type) && n >= 0 && this.k[n].ot !== K.HOLD) {
        const a = this.k[n], b = this.k[n + 1], D = b.t - a.t, U = window.hidden[this.type], o = a.ot === K.BEZIER ? [a.eo[0].speed / U, a.eo[0].influence / 100] : [1 / D, 1 / 6], i = b.it === K.BEZIER ? [b.ei[0].speed / U, b.ei[0].influence / 100] : [1 / D, 1 / 6];
        const X = [0, o[1] * D, D - i[1] * D, D], Y = [0, o[0] * o[1] * D, 1 - i[0] * i[1] * D, 1], f = (P, u) => (1 - u) ** 3 * P[0] + 3 * (1 - u) ** 2 * u * P[1] + 3 * (1 - u) * u * u * P[2] + u ** 3 * P[3];
        let lo = 0, hi = 1; for (let q = 0; q < 60; q++) { const m = (lo + hi) / 2; f(X, m) < t - a.t ? lo = m : hi = m; } const y = f(Y, lo), mix = (p, q) => Array.isArray(p) ? p.map((x, j) => mix(x, q[j])) : p && p.vertices ? { vertices: mix(p.vertices, q.vertices), inTangents: mix(p.inTangents, q.inTangents), outTangents: mix(p.outTangents, q.outTangents) } : p + (q - p) * y;
        return mix(a.v, b.v);
      } let v = this.k[0].v; this.k.forEach(x => { if (x.t <= t + 1e-6) v = x.v; }); return v; }
    nearestKeyIndex(t) { let b = 0; this.k.forEach((x, i) => { if (Math.abs(x.t - t) < Math.abs(this.k[b].t - t)) b = i; }); return b + 1; }
    removeKey(k) { this.g(k); this.k.splice(k - 1, 1); rev++; }
    setValueAtTime(t, v) { const o = this.k.find(x => Math.abs(x.t - t) < 1e-4); if (o) o.v = v; else { const z = Array.isArray(v) ? v.map(() => 0) : [0]; this.k.push({ t, v, it: K.LINEAR, ot: K.LINEAR, ei: this.e(), eo: this.e(), si: z, so: z }); this.k.sort((a, b) => a.t - b.t); } rev++; }
    setValueAtKey(k, v) { this.g(k).v = v; rev++; }
    setInterpolationTypeAtKey(k, a, b) { if (!this.isInterpolationTypeValid(a) || !this.isInterpolationTypeValid(b)) throw new Error('type not allowed'); Object.assign(this.g(k), { it: a, ot: b }); rev++; }
    setTemporalEaseAtKey(k, a, b) { if (a.length !== this.n || b.length !== this.n) throw new Error('wrong ease count'); if (['SHAPE', 'COLOR'].includes(this.type) && [...a, ...b].some(e => e.speed < 0)) throw new Error('negative speed'); Object.assign(this.g(k), { ei: a, eo: b, it: K.BEZIER, ot: K.BEZIER }); rev++; }
  }
  class Group { constructor(name, kids) { this.name = this.matchName = name; this.propertyType = PropertyType.NAMED_GROUP; this.kids = kids; kids.forEach(c => { c.parentProperty = this; }); } get propertyIndex() { return this.parentProperty ? this.parentProperty.kids.indexOf(this) + 1 : 1; } get numProperties() { return this.kids.length; } property(i) { return this.kids[i - 1]; } }
  class Layer extends Group { constructor(name, kids) { super(name, kids); this.id = id++; this.label = this.id % 16 + 1; this.selected = false; this.locked = false; this.threeDLayer = false; } }
  window.CompItem = class { constructor(name, L) { Object.assign(this, { name, id: 900, L, frameDuration: 1 / 25, duration: 10, displayStartTime: 0, time: 0, wa: 0, wd: 10 }); } get workAreaStart() { return this.wa; } set workAreaStart(v) { if (group && (v < 0 || v + this.wd > this.duration + 1e-6)) throw new Error('work area start out of range'); this.wa = v; } get workAreaDuration() { return this.wd; } set workAreaDuration(v) { if (group && (v < this.frameDuration - 1e-6 || this.wa + v > this.duration + 1e-6)) throw new Error('work area out of range'); this.wd = v; } get numLayers() { return this.L.length; } get selectedProperties() { return window.picks || []; } layer(i) { return this.L[i - 1]; } get selectedLayers() { return this.L.filter(l => l.selected); } };
  const T = kids => new Group('ADBE Transform Group', kids);
  const comp = new CompItem('Main', [
    new Layer('Logo', [T([new Prop('Position', 'ThreeD_SPATIAL', [[0, [100, 100, 0]], [2, [500, 400, 0]]], { isSeparationLeader: true }), new Prop('ADBE Scale', 'ThreeD', [[0, [100, 100, 100]], [2, [50, 50, 100]]], { name: 'Scale' }), new Prop('Rotation', 'OneD', [[0, 0], [1, 45], [2, 90]], { unitsText: 'degrees' }), new Prop('Opacity', 'OneD', [[0, 0], [1, 100]], { hasMin: true, hasMax: true, minValue: 0, maxValue: 100 })])]),
    new Layer('Título ✓', [T([new Prop('Rotation', 'OneD', [[.4, 2000], [2.4, 0]])])]),
    new Layer('Background', [T([new Prop('Rotation', 'OneD', []), new Prop('Position', 'ThreeD_SPATIAL', []), new Prop('Opacity', 'OneD', [])])])]);
  comp.L[0].selected = true;
  window.app = { version: 'mock', project: { activeItem: comp, get revision() { return rev; }, set revision(v) { rev = v; } }, beginUndoGroup(n) { if (group) throw new Error('nested'); group = n; past.push(snap()); future = []; },
    executeCommand(id) { if (id === 2415) { window.played = (window.played || 0) + 1; return; } const [a, b] = id === 16 ? [past, future] : [future, past]; if (!a.length) return; b.push(snap()); a.pop().forEach(([p, k, x, name]) => { if (p === comp) { if (group === null) { p.wa = k; p.wd = x; } return; } if (name !== undefined) { p.name = name; return; } p.k = k; if (p.expression !== x) p.expression = x; }); if (!window.frozenRev) rev++; }, endUndoGroup() { undo.push(group); group = null; } };
  let past = [], future = [];
  const snap = () => { const o = []; const w = g => g.kids.forEach(p => p.kids ? w(p) : o.push([p, p.k.map(x => ({ ...x })), p.expression])); comp.L.forEach(l => { w(l); o.push([l, 0, 0, l.name]); }); o.push([comp, comp.wa, comp.wd]); return o; };
  window.$ = { global: {}, os: 'mock' }; window.comp = comp; const ae = window.$;
  let hostSrc; window.calls = 0;
  window.__adobe_cep__ = { requestOpenExtension(id) { (window.fronts = window.fronts || []).push(id); }, registerKeyEventsInterest(s) { window.keysAsked = JSON.parse(s); }, evalScript(s, cb) {
    window.calls++; setTimeout(async () => { let r; try { if (/evalFile/.test(s)) { hostSrc = await (await fetch('jsx/host.jsx')).text(); r = new Function('$', 'return eval(arguments[1])')(ae, hostSrc); } else r = new Function('$', 'return ' + s)(ae); } catch (e) { console.error(e); r = 'EvalScript error.'; } cb(String(r)); }, window.slow && /\.read\(/.test(s) ? window.slow : 2);
  } };
})();
