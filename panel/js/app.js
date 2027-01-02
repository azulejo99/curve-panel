(function () {
  'use strict';
  const C = window.Core, $ = id => document.getElementById(id), cv = $('cv'), g = cv.getContext('2d');
  const COLORS = ['#ff6b6b', '#5fd068', '#5aa9ff', '#ffc24b', '#c98bff', '#3fd6c6', '#ff8fc7', '#b7d84b', '#ff965a', '#9aa7ff'];
  const RULER = 24, AXIS = 52, BASE = 20, BLUE = '#4aa3ff';
  // Hover descriptions: small boxes of a few short lines instead of one long line
  const brief = t => { let l = ''; const all = []; t.replace(/\n/g, ' ').split(' ').forEach(w => { if (l && (l + ' ' + w).length > 30) { all.push(l); l = w; } else l = l ? l + ' ' + w : w; }); return all.concat(l).join('\n'); };
  document.querySelectorAll('[title]').forEach(e => { e.title = brief(e.title); });
  const opt = Object.assign({ relative: false, prop: false, autozoom: true, side: true, pasteRel: false, margin: 15, colour: '', positive: false, stacked: false, transform: true, snap: false }, JSON.parse(localStorage.opt || '{}'));
  const save = () => { localStorage.opt = JSON.stringify(opt); };

  let S = null;               // latest read from After Effects
  let curves = [], shown = [], focus = new Set(), picked = new Map(); // picked: curve id -> key times
  let preview = null;         // uid -> keys while dragging or writing
  let V = { t0: 0, t1: 5, v0: 0, v1: 100 }, frozen = null, ownView = false, glide = null;
  const QUICK = 130; // ms, for looking around: shortcuts, zoom buttons and selecting. After an edit it takes a little longer
  let byLayer = null; // the selection a click on a layer made: grabbing one keyframe then takes just that one, the box takes all
  let byList = false, clicked = null; // byList: the selection came from the layer list, not from choosing keyframes
  let W = 0, H = 0, lock = false, drag = null, busy = false, settling = false, held = {}, mouse = { x: 0, y: 0 }, open = new Set(), hasKeys = {}, viewSig = '', anchor = null, dirty = true;

  // ---------- geometry ----------
  const keysOf = c => preview && preview.get(c.uid) || c.prop.keys;
  const X = t => AXIS + (t - V.t0) / (V.t1 - V.t0) * (W - AXIS), T = x => V.t0 + (x - AXIS) / (W - AXIS) * (V.t1 - V.t0);
  const range = c => {
    const r = rangeNow(c), was = glide && glide.ranges && glide.ranges.get(c.id); if (!was) return r;
    const mix = (x, y) => x + (y - x) * glide.q; return { a: mix(was.a, r.a), m: 1 / mix(1 / was.m, 1 / r.m) };
  };
  // Stacked: each curve fills a strip of its own, 100 high, the first one on top. It works like Relative with the strips moved apart.
  const LANE = 125, laneOf = c => { const l = shown.filter(x => x.prop.keys.length); return (l.length - 1 - l.findIndex(x => x.id === c.id)) * LANE; };
  const strip = c => { const r = range(c), s = scaleOf(c), at = p => s.y(r.a + (laneOf(c) + p) / r.m); return [at(106), at(-6)]; }; // top and bottom in the picture
  const rangeNow = c => {
    if (!opt.relative) return { a: 0, m: 1 };
    if (frozen && frozen.has(c.id)) return frozen.get(c.id);
    const w = C.view(c, c.prop.keys); let lo = Infinity, hi = -Infinity;
    for (let k = 0; k < w.n; k++) { const v = w.val(k); lo = Math.min(lo, v); hi = Math.max(hi, v); }
    if (hi - lo < 1e-9) { const u = Math.max(1, Math.abs(hi) * .1); lo -= u / 2; hi = lo + u; }
    // Relative +: a curve that goes down is shown upside down, so every curve rises. Only the picture changes, never the values.
    if (opt.positive && w.n > 1) { const first = w.val(0), net = w.val(w.n - 1) - first; if (net < -1e-9 || (Math.abs(net) <= 1e-9 && first - lo > hi - first + 1e-9)) return { a: hi, m: -100 / (hi - lo) }; }
    const m = 100 / (hi - lo); return { a: opt.stacked ? lo - laneOf(c) / m : lo, m };
  };
  const scaleOf = c => {
    const r = range(c), px = (H - RULER) / (V.v1 - V.v0);
    return { y: v => H - ((v - r.a) * r.m - V.v0) * px, v: y => ((H - y) / px + V.v0) / r.m + r.a, per: -1 / (px * r.m) };
  };
  const selIdx = c => (picked.get(c.id) || []).map(t => c.prop.keys.findIndex(k => Math.abs(k.t - t) < 5e-4)).filter(i => i >= 0).sort((a, b) => a - b);
  const selection = () => { const m = new Map(); shown.forEach(c => { const k = selIdx(c); if (k.length) m.set(c, k); }); return m; };
  const count = () => { let n = 0; selection().forEach(k => { n += k.length; }); return n; };

  // ---------- colours ----------
  // Every curve its own colour, or one per parameter (the same on every layer), or one per layer
  // By parameter follows the custom of 3D software: X is red, Y green, Z blue, for position, scale, rotation and anything else with these directions.
  // Everything without a direction gets one of the other colours.
  const KNOWN = { 'ADBE Scale': 3, 'ADBE Opacity': 4, 'ADBE Position': 5, 'ADBE Mask Shape': 6, 'ADBE Vector Shape': 7 }, given = new Map();
  function axisOf(c) {
    const name = c.prop.chain[c.prop.chain.length - 1][0], pos = /^ADBE Position_([012])$/.exec(name), rot = /^ADBE Rotate ([XYZ])$/.exec(name); // the Rotation of a 2D layer turns around Z
    return pos ? +pos[1] : rot ? 'XYZ'.indexOf(rot[1]) : c.kind === 'n' && c.dims.length < c.prop.dims && c.dims[0] < 3 ? c.dims[0] : -1;
  }
  const spread = n => n < COLORS.length ? COLORS[n] : 'hsl(' + Math.round((n * 137.5 + 20) % 360) + ',62%,' + (n % 2 ? 62 : 74) + '%)'; // never runs out
  const layerColour = i => spread(i - 1);
  // After Effects' own label colours, by number, as they come out of the box; scripts cannot read changed ones reliably
  const LABELS = ['#666666', '#b53838', '#e4d84c', '#a9cbc7', '#e5bcc9', '#a9a9ca', '#e7c19e', '#b3c7b3', '#677de0', '#4aa44c', '#8e2c9a', '#e8920d', '#7f452a', '#f46dd6', '#3da2a5', '#a89677', '#3f7a3f'];
  function paramColour(c) {
    const axis = axisOf(c), chain = c.prop.chain, id = chain[chain.length - 1][0]; return axis >= 0 ? COLORS[axis] : plainColour(id);
  }
  function plainColour(id) {
    if (id in KNOWN) return COLORS[KNOWN[id]];
    if (!given.has(id)) given.set(id, 3 + Object.keys(KNOWN).length + given.size); // kept for as long as the panel is open
    return spread(given.get(id));
  }
  // By kind: all of Position one colour, all of Scale, all of Rotation, whatever the direction
  function kindColour(c) {
    const id = c.prop.chain[c.prop.chain.length - 1][0], n = /^ADBE Position(_[012])?$/.test(id) ? 0 : id === 'ADBE Scale' ? 1 : /^ADBE (Rotate [XYZ]|Orientation)$/.test(id) ? 2 : -1;
    return n < 0 ? plainColour(id) : COLORS[n];
  }
  const LOOKS = { param: paramColour, kind: kindColour };
  // Without a button on, every curve in the graph gets a colour of its own. It keeps that one, also in the list while its layer is not selected.
  const own = new Map(), ownId = (layer, name, nth) => layer + '|' + name + '|' + nth;
  function colourCurves() {
    const at = new Map(S.layers.map(L => [L.id, L.i])), taken = new Set(), seenNames = {}, inLayer = {};
    curves.forEach(c => {
      if (opt.colour) { c.color = LOOKS[opt.colour] ? LOOKS[opt.colour](c) : layerColour(at.get(c.layer) || 1); return; }
      const q = c.layer + '|' + c.name, id = ownId(c.layer, c.name, seenNames[q] = (seenNames[q] || 0) + 1), n = inLayer[c.layer] = (inLayer[c.layer] || 0) + 1;
      let colour = own.get(id) || spread(n - 1); for (let i = 0; taken.has(colour); i++) colour = spread(i); taken.add(colour); own.set(id, colour); c.color = colour;
    });
  }
  function rowColour(L, n, nth, i) { // a parameter of a layer that is not selected
    if (opt.colour) return LOOKS[opt.colour] ? LOOKS[opt.colour](n.look) : layerColour(L.i);
    const id = ownId(L.id, n.name, nth); if (!own.has(id)) own.set(id, spread(i)); return own.get(id);
  }

  // ---------- data ----------
  function accept(data) {
    S = data;
    if (!S.comp) { curves = []; shown = []; layersUI(); refresh(); return; }
    curves = [];
    S.data.forEach(L => L.props.forEach(p => {
      p.keys.forEach((k, i) => { k.o = i; });
      C.buildCurves(L.id, p).forEach(c => curves.push(c));
    }));
    S.data.forEach(L => { called[L.id] = namesOf(L.props); seen.add(L.id); }); keep(S, S.data); learnNames(); learnValues();
    colourCurves();
    const ids = new Set(curves.map(c => c.id)); if (livePick && !curves.some(c => livePick.has(c.id))) livePick = null;
    if (aim && aim.whole.concat(aim.far.map(x => x[0])).every(id => S.data.some(L => L.id === id))) {
      const a = aim; aim = null; const far = a.far.map(([id, name, nth]) => curves.filter(c => c.layer === id && c.name === name)[nth - 1]).filter(Boolean);
      focus = new Set(a.rows.concat(far.map(c => c.id), curves.filter(c => a.whole.includes(c.layer) && C.nameMatches(c.name, filter) && (!lock || isPinned(c)) && inLive(c)).map(c => c.id)).filter(id => ids.has(id)));
      picked = new Map([...focus].map(id => [id, allKeys(id)])); byList = true; byLayer = a.whole.length ? picked : null;
    }
    focus = new Set([...focus].filter(id => ids.has(id)));
    applyFocus();
    const sig = S.comp + '|' + shown.map(c => c.id).join();
    if (sig !== viewSig) { const fresh = !viewSig.startsWith(S.comp + '|'); viewSig = sig; if (shown.length || fresh) { ownView = false; if (opt.autozoom) { if (fresh) fitHome(true); else glideTo(() => fitHome(), null, QUICK); } } } // with nothing to show, the view stays where it is
    layersUI(); refresh();
  }
  // What the animated parameters of each layer are called. Selected layers are known already; the filter asks After Effects about the rest.
  let called = {}, learning = false;
  const namesOf = props => props.flatMap(p => { const cs = p.kind === 'n' && !p.keys ? [] : C.buildCurves(0, Object.assign({ path: [0], keys: [] }, p)); return cs.length ? cs.map(c => ({ name: c.name, look: c })) : [{ name: p.label, fixed: p.kind === 'x', look: { kind: p.kind, dims: [0], prop: { chain: p.chain, dims: 1 } } }]; }); // fixed: not editable here
  async function learnNames() {
    const lacking = () => S && S.comp ? S.layers.filter(L => !called[L.id] && (C.hasTerms(filter) || seen.has(L.id) || (opt.flat && hasKeys[L.id] !== false))) : [];
    if (learning || !lacking().length) return; learning = true;
    try {
      for (;;) {
        const part = lacking().slice(0, 5).map(L => L.id); if (!part.length) break;
        if (busy || settling || drag) { await new Promise(r => setTimeout(r, 60)); continue; }
        const r = await Host.call('names', { ids: part }); part.forEach((id, i) => { called[id] = namesOf(r[i] || []); }); layersUI(); refresh();
      }
    } catch (e) { Boot.note('NAMES ' + e.message); } finally { learning = false; }
  }
  // Listed layers that are not selected still show their numbers. Their keyframes are remembered, and read again after anything changed.
  const kept = new Map(); let keptComp = 0, fetching = false; // layer id -> { rev, curves }
  function keep(from, data) {
    if (from.comp !== keptComp) { kept.clear(); keptComp = from.comp; }
    data.forEach(L => { const list = []; L.props.forEach(p => { p.keys.forEach((k, i) => { k.o = i; }); C.buildCurves(L.id, p).forEach(c => list.push(c)); }); kept.set(L.id, { rev: from.rev, at: performance.now(), curves: list }); });
  }
  const curveOf = id => curves.find(c => c.id === id) || [...kept.values()].reduce((a, L) => a || L.curves.find(c => c.id === id), null) || undefined;
  async function learnValues(now, again) { // now: layers just changed from here, read at once; again: a routine check of the ones read longest ago
    if (!S || !S.comp || (fetching && !now)) return;
    const mine = new Set(S.data.map(L => L.id)), finding = C.hasTerms(filter), shutNow = finding ? shut : closed;
    const need = now || S.layers.map(L => L.id).filter(id => !mine.has(id) && (finding || opt.flat || seen.has(id)) && called[id] && (opt.flat || !shutNow.has(id)) && (again || !kept.has(id) || kept.get(id).rev !== S.rev)).sort((a, b) => again ? (kept.has(a) ? kept.get(a).at : 0) - (kept.has(b) ? kept.get(b).at : 0) : 0).slice(0, again ? 3 : 5);
    if (!need.length) return; fetching = true;
    try {
      const rev = S.rev, r = await Host.call('read', { ids: need }); if (!S || r.comp !== S.comp || (!now && (drag || busy || settling))) return;
      const before = JSON.stringify(need.map(id => kept.has(id) && kept.get(id).curves.map(c => c.prop))); keep({ comp: r.comp, rev }, r.data); r.data.forEach(L => { called[L.id] = namesOf(L.props); });
      need.forEach(id => { if (!kept.has(id)) kept.set(id, { rev, at: performance.now(), curves: [] }); });
      if (now || JSON.stringify(need.map(id => kept.get(id).curves.map(c => c.prop))) !== before) layersUI();
    } catch (e) { Boot.note('VALUES ' + e.message); } finally { fetching = false; }
  }
  let filter = ''; // only parameters with a matching name are listed and drawn; never saved, so nothing stays hidden by surprise
  /* Pins: a pinned layer ('L' and its number) or parameter (the id of its curve) is one to come back to with the Pinned button (lock): then the graph and the list have
     just those, whatever is selected in After Effects. With the button off pins change nothing, only what was clicked is there. Each composition has its own, remembered with the project. With nothing pinned yet it takes what is
     in the graph at that moment, until it is switched off again (lent). */
  let pins = new Set(), pinsOf = null, lent = false;
  const isPinned = c => pins.has('L' + c.layer) || pins.has(c.id), layerOf = pin => pin[0] === 'L' ? +pin.slice(1) : +pin.split(':')[0], pinned = () => [...new Set([...pins].map(layerOf))];
  const asked = list => ({ ids: list, also: lock ? pinned() : [] }); // pins only count while Pinned is on
  function pinsFor(d) { // true when another composition brings other pins
    const [proj, comp] = pinsOf || [null, null]; if (d.proj === proj && d.comp === comp) return false; pinsOf = [d.proj, d.comp];
    if (d.comp === comp && !proj) { savePins(); return false; } // the project got its name just now
    let all = {}; try { all = JSON.parse(localStorage.pins || '{}'); } catch (e) { /* start again */ }
    const was = pinned().join(); pins = new Set(d.proj ? all[d.proj + '|' + d.comp] || [] : loose.get(d.comp) || []); lent = false; return pinned().join() !== was;
  }
  const loose = new Map(); // for projects that have not been saved yet
  function savePins() {
    if (!pinsOf || lent) return; const [proj, comp] = pinsOf; if (!proj) return void loose.set(comp, [...pins]);
    let all = {}; try { all = JSON.parse(localStorage.pins || '{}'); } catch (e) { /* start again */ }
    const key = proj + '|' + comp; delete all[key]; if (pins.size) all[key] = [...pins]; const keys = Object.keys(all); keys.slice(0, Math.max(0, keys.length - 200)).forEach(k => { delete all[k]; }); localStorage.pins = JSON.stringify(all);
  }
  async function togglePin(key) { // a pin on one of several chosen layers or parameters counts for all of them
    if (!S || !S.comp || busy || settling || drag) return; lent = false;
    if (key[0] === 'L') {
      const id = +key.slice(1), on = !pins.has(key), list = ids().includes(id) && !lock ? ids() : [id]; list.forEach(x => { [...pins].forEach(q => { if (layerOf(q) === x) pins.delete(q); }); if (on) pins.add('L' + x); });
    } else {
      const c = curveOf(key); if (!c) return; const on = !isPinned(c), list = focus.has(key) ? [...focus].map(curveOf).filter(Boolean) : [c];
      list.forEach(x => {
        const whole = 'L' + x.layer; if (on) { if (!pins.has(whole)) pins.add(x.id); return; }
        if (pins.delete(whole)) (kept.get(x.layer) || { curves: [] }).curves.forEach(o => pins.add(o.id)); // all but this one
        pins.delete(x.id);
      });
    }
    if (lock && !pins.size) { lock = false; toggles(); } savePins(); await read(ids());
  }
  let livePick = null; // Live: the curves of the parameters that are selected in After Effects, null when only whole layers are
  const inLive = c => !opt.live || !livePick || livePick.has(c.id);
  // Live: after a click on the empty part of the list nothing is in the graph, until something is clicked or something else is selected in After Effects
  let blank = null; const here = () => String(S.sel) + timeline, blanked = () => opt.live && blank !== null && blank === here() && !focus.size;
  function applyFocus() {
    const fits = curves.filter(c => C.nameMatches(c.name, filter)), live = new Set(ids()); focus = new Set(fits.filter(c => focus.has(c.id) && (!lock || isPinned(c)) && inLive(c)).map(c => c.id));
    const chosen = c => !focus.size || focus.has(c.id); shown = fits.filter(c => lock ? isPinned(c) && chosen(c) : live.has(c.layer) && chosen(c) && inLive(c));
    if (focus.size) blank = null; else if (blanked()) shown = [];
    // Never keep keyframes selected on curves that are out of sight
    const seen = new Set(shown.map(c => c.id)); [...picked.keys()].forEach(id => { if (!seen.has(id)) picked.delete(id); });
  }
  const ids = () => S && S.data ? S.live || S.data.map(d => d.id) : []; // the layers that are selected; S.data also holds the pinned ones
  let reading = false, wanted = null;
  let lastData = '', readMs = 0;
  async function read(list, quiet) { // list null: follow After Effects' selection. quiet: a routine check, redraw only if something changed
    if (reading) { if (!quiet) wanted = { list }; return; }
    reading = true; wanted = null; const began = performance.now(); // anything still waiting is older than this read
    try {
      const d = await Host.call('read', asked(list)); readMs = performance.now() - began;
      // Selected something else in After Effects just before this read: these are not its layers yet, so let the next check see that it changed
      if (list && !lock && S && S.comp === d.comp && String(d.sel) !== String(list)) d.sel = S.sel;
      if (!drag && !busy) {
        if (d.comp && pinsFor(d) && lock && pins.size) wanted = wanted || { list }; // its pinned layers have to be read too
        const data = JSON.stringify([d.comp, d.sel, d.live, d.layers, d.data]);
        if (quiet && data === lastData) { S.t = d.t; S.rev = d.rev; dirty = true; }
        else { lastData = data; known = animation(d); preview = null; accept(d); }
      } else wanted = wanted || { list };
    }
    finally { reading = false; }
    if (wanted && !drag && !busy) { const w = wanted; wanted = null; await read(w.list); }
  }
  /* Live in the viewport, with the plug-in: while something is dragged it gets every new position, the next one when the last one is done, so nothing piles up.
     Before the finished edit is written it puts everything back, so that edit is the only step to undo. Here After Effects is only told what to show. */
  const showing = { on: false, off: false, sent: null, wait: false, props: new Map(), done: null, n: 0, ms: 0 };
  function aboutProp(n, c) { // what is there now, so that the plug-in can check that it found the right property
    const p = c.prop, l = ['stream', n, c.layer, p.path.length]; p.path.forEach((i, j) => l.push(i, encodeURIComponent(p.chain[j][0]))); l.push(p.keys.length);
    p.keys.forEach(k => { const v = p.kind !== 't' && k.v || [], e = p.kind !== 't' && k.ei ? [...k.ei, ...k.eo].flat() : []; l.push(k.t, k.it + k.ot, v.length, ...v, e.length, ...e); }); return l.join(' ');
  }
  function wantedOf(c, op) { // every keyframe as it should be: where it comes from, its time, and what is different about it. null: not possible like this
    if (!op) return '='; const l = [], list = v => [v ? v.length : 0, ...(v || [])], look = r => !r || c.prop.kind === 't' ? ['-'] : [r.it + r.ot, ...list(r.v), ...list(r.ei.flat()), ...list(r.eo.flat()), ...list(r.si), ...list(r.so)];
    const sets = new Map(op.set.map(r => [r.k, r])), moves = new Map(op.move.map(m => [m.k, m.t])), gone = new Set(op.del);
    c.prop.keys.forEach((k, i) => { if (!gone.has(i + 1)) l.push([moves.has(i + 1) ? moves.get(i + 1) : k.t, i, moves.has(i + 1) ? moves.get(i + 1) : '=', ...look(sets.get(i + 1))]); });
    op.add.forEach(a => l.push([a.t, a.k - 1, a.t, ...look(a.set)])); const t = l.map(k => k[0]).sort((a, b) => a - b); if (!l.length || t.some((x, i) => i && x - t[i - 1] < 1e-4)) return null;
    return l.length === c.prop.keys.length && !op.add.length && l.every(k => k[2] === '=' && k[3] === '-') ? '=' : l.length + ' ' + l.map(k => k.slice(1).join(' ')).join(' ');
  }
  function showLive() {
    const s = showing; if (s.done || busy || settling) return;
    if (!drag) { s.off = false; if (s.on) { busy = true; endLive().then(ok => { busy = false; dirty = true; if (!ok) notBack(); }); } return; }
    if (s.on && performance.now() - s.at > 3000) { s.at = performance.now(); Host.tell(['hold']); } // still here, the mouse is only resting
    if (s.wait || s.off || !Host.live() || preview === s.sent || (!preview && !s.on)) return;
    const lines = [], seen = new Set(), put = (q, text) => { if (text !== null && text !== q.text) { q.text = text; lines.push('state ' + q.n + ' ' + text); } };
    if (preview) preview.forEach((keys, uid) => {
      const c = curves.find(x => x.uid === uid) || [...kept.values()].reduce((a, L) => a || L.curves.find(x => x.uid === uid), null), p = c && c.prop, layer = c && S.layers.find(l => l.id === c.layer); if (!c || !layer || layer.locked || !p.chain || !p.keys.length || !p.keys[0].ei || p.keys.length > 2000) return;
      const text = wantedOf(c, C.makeOp(c.layer, p, keys)); let q = s.props.get(uid); seen.add(uid); if (!q && (text === '=' || text === null)) return;
      if (!q) { s.props.set(uid, q = { n: s.props.size + 1, text: '=' }); lines.push(aboutProp(q.n, c)); } put(q, text);
    });
    s.props.forEach((q, uid) => { if (!seen.has(uid)) put(q, '='); }); s.sent = preview; if (!lines.length) return;
    if (!s.on) { s.on = true; s.n = s.ms = s.most = 0; lines.unshift('live ' + S.comp); } s.wait = true; s.at = performance.now(); Host.tell([...lines, 'go']);
  }
  const notBack = () => { Boot.say('After Effects could not put the keyframes back after the live drag. Press Ctrl+Z in After Effects.', true); read(ids()); };
  function endLive() { // true when everything is back where it was
    const s = showing; if (!s.on) return Promise.resolve(true); if (s.done) return s.done.promise; const began = performance.now(), d = s.done = {};
    d.promise = new Promise(r => { d.ok = r; setTimeout(r, 10000, false); }).then(ok => { Boot.note('LIVE ' + s.n + ' positions, ' + (s.n ? s.ms / s.n : 0).toFixed(1) + ' ms each, longest ' + s.most.toFixed(0) + ', put back in ' + Math.round(performance.now() - began) + ' ms' + (ok ? '' : ', NOT BACK')); clearLive(); return ok; });
    Host.tell(['stop']); return d.promise;
  }
  function clearLive() { const s = showing; s.on = s.wait = false; s.done = s.sent = null; s.props.clear(); }
  function heardLive(word, more) {
    const s = showing;
    if (word === 'did') { const ms = parseFloat(more) || 0; s.n++; s.ms += ms; s.most = Math.max(s.most, ms); s.wait = false; if (drag && !s.done) showLive(); }
    else if (word === 'skip' || word === 'bad') Boot.note('LIVE ' + word + ' ' + more);
    else if (word === 'no') { Boot.note('LIVE no ' + more); if (s.done) s.done.ok(true); else clearLive(); s.off = true; }
    else if (s.done) s.done.ok(word === 'gone' || more === 'ok'); // gone: the plug-in puts everything back by itself when the line breaks
    else if (s.on) { clearLive(); s.off = true; } // it stopped by itself
  }
  let followed = false; // the last drag moved the view
  // Which keyframes were selected before and after each edit, so undo and redo can bring that back when keyframes changed their times
  const trail = new Map(), state = () => JSON.stringify([S.comp, S.data.slice().sort((a, b) => a.id - b.id)]), mark = () => { const k = state(); trail.delete(k); trail.set(k, new Map(picked)); if (trail.size > 30) trail.delete(trail.keys().next().value); };
  function retrace() { const p = trail.get(state()); if (p) picked = new Map([...p].filter(([id]) => curves.some(c => c.id === id))); }
  const opsOf = edited => { const ops = []; edited.forEach((keys, uid) => {
    const c = curves.find(x => x.uid === uid) || [...kept.values()].reduce((a, L) => a || L.curves.find(x => x.uid === uid), null), op = c && C.makeOp(c.layer, c.prop, keys); if (op) ops.push(op);
  }); return ops; };
  async function write(edited, label, pickedAfter) {
    fresh = false; const ops = opsOf(edited);
    if (!ops.length) { ghost = null; preview = null; frozen = null; if (followed) reframe(); followed = false; refresh(); return; }
    mark(); preview = edited; busy = true; settling = true; dirty = true;
    let failed = null;
    try { if (!await endLive()) throw new Error('After Effects did not finish the live drag, so nothing was changed. Please check the keyframes there, and press Ctrl+Z if needed.');
      const r = await Host.call('apply', { comp: S.comp, ops, label }); Boot.note('EDIT ' + label + ' ' + r.before + ' > ' + r.after + (r.calib ? ' speed units ' + r.calib : '')); if (!r.angles) Boot.say('After Effects gave no way to measure the speed here, so the angled handles were left flat.', true); if (pickedAfter) picked = pickedAfter; }
    catch (e) { failed = e; }
    busy = false; frozen = null; wanted = null; const was = ranges();
    try { await read(ids()); } finally { settling = false; } { const away = [...new Set(ops.map(o => o.layer))].filter(id => !ids().includes(id)); if (away.length) await learnValues(away); } preview = null; if (!failed && S.comp) mark();
    if (failed) Boot.say(failed.message, true); else reframe(was);
    followed = false; refresh(); paint();
  }
  const timesAfter = edited => {
    const m = new Map();
    selection().forEach((ks, c) => m.set(c.id, (edited.get(c.uid) || c.prop.keys).filter((k, _, all) => C.isPicked(all, k, ks)).map(k => k.t)));
    return m;
  };
  /* Selecting parameters in After Effects' timeline shows just those here, with the same keyframes selected.
     Only a new choice made there counts; changes that come from the panel's own edits are taken as they are. */
  let timeline = '[]', acted = 0, theirs = null; // theirs: what is shown because of the timeline, until something else is chosen here
  let again = false, fresh = false; // again: back from After Effects, so what is selected there counts even if it did not change; fresh: just taken over, so the first click only wakes the panel
  function followTimeline(p, acts) {
    if (again) { again = false; if (!count() && !blanked() && (!focus.size || theirs === [...focus].join()) && (p.props || []).some(x => x[3].length)) { timeline = ''; acted = acts; } }
    const now = JSON.stringify(p.props || []); if (now === timeline && acts === acted) return;
    if (acts === acted && !lock && String(p.sel) !== String(S.sel)) return; // the layers are read first
    const own = acts !== acted, same = now === timeline; timeline = now; acted = acts; if (own || same) return;
    if (lock) { // what is in the graph stays, but keyframes chosen there can be chosen here too
      const got = new Map(); p.props.forEach(([layer, path, , keys]) => shown.forEach(c => { const some = c.uid === layer + ':' + path ? keys.map(k => allKeys(c.id)[k - 1]).filter(t => t !== undefined) : []; if (some.length) got.set(c.id, some); }));
      if (got.size) { picked = got; byList = false; fresh = true; refresh(); } return;
    }
    const leaves = p.props.filter(x => x[2]), hits = new Map();
    leaves.forEach(([layer, path, , keys]) => curves.forEach(c => { if (c.uid === layer + ':' + path) hits.set(c.id, keys); }));
    if (!hits.size) p.props.filter(x => !x[2]).forEach(([layer, path]) => curves.forEach(c => { if (c.uid.startsWith(layer + ':' + path + '.')) hits.set(c.id, []); })); // a whole group, such as Transform
    if (opt.live) {
      livePick = hits.size ? new Set(hits.keys()) : null; hits.forEach((_, id) => closed.delete(curves.find(c => c.id === id).layer));
      if (!hits.size) { theirs = null; focus = new Set(); picked = new Map(); return accept(S); }
    }
    if (hits.size) {
      focus = new Set(hits.keys()); byList = true;
      picked = new Map([...hits].map(([id, keys]) => { const all = allKeys(id), some = keys.map(k => all[k - 1]).filter(t => t !== undefined); if (some.length && some.length < all.length) byList = false; return [id, some.length ? some : all]; }));
      theirs = [...focus].join(); fresh = true; return accept(S);
    }
    if (!p.props.length && theirs !== null && theirs === [...focus].join()) { theirs = null; focus = new Set(); picked = new Map(); accept(S); } // nothing chosen there any more: everything again
  }
  let polls = 0, polling = false, resting = 0;
  Boot.state = () => 'checks ' + polls + (polling ? ' (waiting)' : '') + ', hidden ' + document.hidden + ', busy ' + [busy, settling, reading, !!drag].map(Number).join('') + ', read ' + Math.round(readMs) + ' ms, lock ' + lock;
  let askedAt = 0;
  /* What the plug-in says about the time. During playback After Effects keeps its own time line where it was, and so does S.t, which the edits use;
     only the line in the graph runs along. Stopped, S.t follows at once instead of waiting for the next check. */
  let running = null, theirComp = null, toldAt = -1e9, sentAt = -1e9;
  const shownTime = () => running !== null && !(drag && drag.type === 'time') ? running : S.t;
  function heard(m) {
    if (m.live) return heardLive(m.live, m.more);
    if (m.comp) { theirComp = m.comp; return; }
    const same = S && S.comp && theirComp && Math.abs(theirComp.dur - S.dur) < .002 && Math.abs(theirComp.fps * S.fd - 1) < .001;
    if (m.off || !same) { if (m.off) theirComp = null; if (running !== null) { running = null; dirty = true; } return; }
    const f = Math.round((m.t + S.start) / S.fd) * S.fd - S.start, t = Math.abs(f - m.t) < 1e-4 ? f : m.t; // it comes with six decimals
    if (m.playing) { if (t !== running) { running = t; dirty = true; } return; }
    if (running !== null) { running = null; dirty = true; }
    if (timeBusy || timeWanted !== null || (drag && drag.type === 'time') || performance.now() - sentAt < 300) return; // that is this panel's own move coming back
    toldAt = performance.now(); if (Math.abs(t - S.t) > 1e-6) { S.t = t; dirty = true; }
  }
  async function tick() {
    if (polling || busy || settling || drag || reading || showing.on || Host.refused()) return;
    // Asking After Effects something can make it show its own mouse cursor for an instant, which blinks where the panel shows another one: ask less often there
    if ((hot || warm || space || running !== null) && performance.now() - askedAt < 1500) return; const rare = performance.now() - askedAt > 1400; askedAt = performance.now();
    if (document.hidden && ++resting % 4) return; // look less often while the panel is tucked behind another
    polling = true;
    const follows = async (list, quiet) => { // an animation changed in After Effects itself reframes just like an edit made here
      const was = ranges(), sig = viewSig, old = S && JSON.stringify(S.data); await read(list, quiet);
      if (S && S.comp && shown.length && sig === viewSig && !drag && !busy && !settling && JSON.stringify(S.data) !== old) reframe(was);
    };
    try {
      const acts = Host.acts(), p = await Host.call('poll'); polls++;
      if (drag || busy || settling || reading) return;
      if (!S || p.comp !== S.comp) { if (p.comp || !S || S.comp) { lock = false; if (lent) { pins = new Set(); lent = false; } toggles(); await read(null); } return; }
      if (!p.comp) return;
      const moved = String(p.sel) !== String(S.sel), changed = p.rev === null ? rare || polls % 6 === 0 : p.rev !== S.rev;
      if (p.t !== S.t && toldAt < askedAt) { S.t = p.t; dirty = true; }
      if (String(p.work) !== String(S.work)) { S.work = p.work; known = animation(S); dirty = true; if (inOut()) goHome(); }
      if (moved && !lock) await follows(null);
      else if (moved || changed || p.n !== S.n) { if (changed && p.rev !== null) Boot.note('CHANGED outside the panel ' + S.rev + ' > ' + p.rev); await follows(ids()); }
      // Safety net: some changes may not raise the project's change counter, so re-read now and then while that is cheap
      else if ((rare || polls % 6 === 0) && readMs < 60) await follows(ids(), true);
      if (acts === Host.acts() && !drag && !busy && !settling && !reading) followTimeline(p, acts);
      if (!drag && !busy && !settling && !reading) await scanLayers();
      if (Host.refused()) return; await learnValues(); if (polls % 6 === 3 && readMs < 60) await learnValues(null, true);
    } catch (e) { Boot.note('POLL ' + e.message); }
    finally { polling = false; }
  }
  // Coming back from After Effects, by hovering or clicking: take the keyboard and look right away at what is selected there. Shortcuts wait for that.
  let away = false, arriving = null;
  function arrive() { if (away) { away = false; again = true; look(); } }
  function look() {
    const mine = arriving = (async () => { while (polling || reading) await pause(10); await tick(); })().finally(() => { if (arriving === mine) arriving = null; });
  }
  function ready(fn) { if (!arriving && again) look(); return arriving ? arriving.then(fn) : fn(); }
  window.addEventListener('blur', () => { away = true; });
  window.addEventListener('focus', arrive);
  document.documentElement.addEventListener('mouseenter', e => {
    if (e.buttons || drag) return;
    if (!document.hasFocus()) { away = true; window.focus(); if (!typing()) cv.focus(); Host.front(); setTimeout(() => Boot.note('keyboard on hover: ' + (document.hasFocus() ? 'yes' : 'no')), 300); }
    arrive();
  });
  // Undo and redo run in order, even when pressed quickly or while an edit is still being written.
  // After Effects sometimes reacts to the same key press itself, so first see whether it already did the job.
  const pause = ms => new Promise(r => setTimeout(r, ms)), animation = d => JSON.stringify([d.comp, d.data, d.work]);
  let line = Promise.resolve(), known = '', waiting = 0; // known: the animation as the panel last saw it
  function history(redo, button) { leave(); // button: After Effects cannot have seen a click, so no need to check
    const name = redo ? 'REDO' : 'UNDO', idle = !waiting++, editing = busy || !!drag, pressed = known, shapes = () => new Map(shown.map(c => [c.id, c.prop.keys])), seenThen = shapes(); Boot.note(name + (button ? ' button' : ' key'));
    line = line.then(async () => {
      while (busy || drag || reading || timeBusy || showing.on) await pause(15);
      settling = true; const before = idle && !editing ? pressed : known, old = idle && !editing ? seenThen : shapes();
      try {
        if (!S || !S.comp) return;
        let now = null;
        if (!button) { await pause(120); while (reading) await pause(15); now = await Host.call('read', asked(ids())); }
        if (now && animation(now) !== before) Boot.note(name + ' done by After Effects, now at ' + now.rev);
        else { const r = await Host.call('history', { redo }); Boot.note(name + ' ' + r.before + ' > ' + r.after); }
        wanted = null; const was = ranges(), sig = viewSig, had = count(); await read(lock ? ids() : null); if (had && S.comp) retrace();
        if (sig === viewSig) reframe(was); refresh();
        { const list = shown.filter(c => c.prop.keys.length && old.has(c.id) && old.get(c.id).length && JSON.stringify(old.get(c.id)) !== JSON.stringify(c.prop.keys)).map(c => ({ c, keys: old.get(c.id) })); if (list.length) { sweep = { at: performance.now(), list }; ghost = { at: 0, list: list.map(o => ({ id: o.c.id, c: o.c, keys: o.keys })) }; } }
        paint(); [60, 200, 500].forEach(ms => setTimeout(paint, ms));
        if (!typing()) { window.focus(); cv.focus(); }
      } catch (e) { Boot.note(name + ' failed: ' + e.message); Boot.say(e.message, true); }
      finally { settling = false; waiting--; }
    });
  }
  let timeWanted = null, timeBusy = false;
  async function sendTime(t) {
    if (t === S.t) return;
    S.t = t; dirty = true; timeWanted = t; sentAt = performance.now(); if (timeBusy) return;
    timeBusy = true;
    try { while (timeWanted !== null) { const x = timeWanted; timeWanted = null; await Host.call('setTime', { t: x }); } } finally { timeBusy = false; sentAt = performance.now(); }
  }

  // ---------- view ----------
  function fit(onlySel, whole) { // whole: without any curves, show the time between the in and out points
    let a = Infinity, b = -Infinity, lo = Infinity, hi = -Infinity;
    const add = (t, y) => { a = Math.min(a, t); b = Math.max(b, t); lo = Math.min(lo, y); hi = Math.max(hi, y); };
    const from = onlySel && count() ? selection() : new Map(shown.map(c => [c, null]));
    from.forEach((ks, c) => {
      const w = C.view(c, c.prop.keys), r = range(c), d = v => (v - r.a) * r.m;
      for (let k = 0; k < w.n; k++) {
        if (ks && !ks.includes(k)) continue;
        add(w.keys[k].t, d(w.val(k)));
        ['i', 'o'].forEach(s => { if (w.has(k, s) && w.ease(k, s).type === 'B') { const o = w.offset(k, s); add(w.keys[k].t + o.t, d(w.val(k) + o.v)); } });
      }
    });
    if (a === Infinity) { if (whole && S && S.comp) { const f = opt.margin / (100 - 2 * opt.margin) * 100; V = Object.assign(workTime(), { v0: -f, v1: 100 + f }); } dirty = true; return; }
    if (b - a < 1e-6) { const p = 10 * S.fd; a -= p; b += p; }
    if (hi - lo < 1e-6) { const p = Math.max(1, Math.abs(hi) * .1); lo -= p; hi += p; }
    const m = opt.margin / 100, f = m / (1 - 2 * m);
    V = { t0: a - (b - a) * f, t1: b + (b - a) * f, v0: lo - (hi - lo) * f, v1: hi + (hi - lo) * f }; dirty = true;
  }
  // Time runs from the in to the out point; the height fits what the selected curves do in between
  function workTime() { const [a, b] = S.work, e = (b - a) * .08; return { t0: a - e, t1: b + e }; }
  function fitWork(all) { // all: everything in the graph, not just the curves with selected keyframes
    if (!S || !S.comp) return;
    const [a, b] = S.work, m = opt.margin / 100, list = !all && count() ? [...selection().keys()] : shown; let lo = Infinity, hi = -Infinity;
    list.forEach(c => { const r = range(c), keys = c.prop.keys, see = t => { const y = (C.valueAt(c, keys, t) - r.a) * r.m; lo = Math.min(lo, y); hi = Math.max(hi, y); }; if (!keys.length) return; for (let i = 0; i <= 200; i++) see(a + (b - a) * i / 200); keys.forEach(k => { if (k.t >= a && k.t <= b) see(k.t); }); });
    if (opt.stacked) { const l = list.filter(c => c.prop.keys.length).map(laneOf); if (l.length) { lo = Math.min(...l); hi = Math.max(...l) + 100; } } else if (opt.relative) { lo = 0; hi = 100; } // every curve fills this, whatever part of it lies between in and out
    if (lo === Infinity) { lo = V.v0; hi = V.v1; } else {
      if (hi - lo < 1e-6) { const p = Math.max(1, Math.abs(hi) * .1); lo -= p; hi += p; }
      const f = (hi - lo) * m / (1 - 2 * m); lo -= f; hi += f;
    }
    V = Object.assign(workTime(), { v0: lo, v1: hi }); ownView = true; dirty = true;
  }
  delete opt.grid; // there were grids to choose from once
  // Where auto zoom goes: to all keyframes, or with In and out switched on always to the time between those two points
  const inOut = () => opt.autozoom && !!opt.inout;
  function fitHome(whole) { if (inOut() && shown.some(c => c.prop.keys.length)) { fitWork(true); ownView = false; } else fit(false, whole); }
  function goHome() { ownView = false; glideTo(() => fitHome(true), null, QUICK); }
  function frameAll() { ownView = false; glideTo(() => { fit(false, true); ownView = inOut(); }, null, QUICK); } // H always shows everything
  $('zoomWork').onclick = () => { if (opt.autozoom) { opt.inout = !opt.inout; save(); toggles(); goHome(); } else glideTo(() => fitWork(true), null, QUICK); cv.focus(); }; // without auto zoom: just once
  function zoom(x, y, fx, fy) {
    const t = T(x), v = V.v0 + (H - y) / (H - RULER) * (V.v1 - V.v0);
    fx = C.clamp((V.t1 - V.t0) * fx, .01, 1e5) / (V.t1 - V.t0); fy = C.clamp((V.v1 - V.v0) * fy, 1e-5, 1e8) / (V.v1 - V.v0);
    V = { t0: t - (t - V.t0) * fx, t1: t + (V.t1 - t) * fx, v0: v - (v - V.v0) * fy, v1: v + (V.v1 - v) * fy }; ownView = true; dirty = true;
  }

  // ---------- drawing ----------
  const num = (x, d = 3) => String(+x.toFixed(d));
  const nice = x => { const p = Math.pow(10, Math.floor(Math.log10(x))), f = x / p; return (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * p; };
  const ZERO = '#8c8c8c', SIGN = v => Math.abs(v) < 1e-9 ? '#f0f0f0' : v > 0 ? '#8ccf96' : '#ec8c8c'; // numbers on the left: green above zero, red below
  const SIDE = { i: '#f4ab63', o: '#58d3bd' }; // left and right handles, the same colours as their boxes in style.css
  function handles(c, w, k, fn) {
    ['i', 'o'].forEach(side => { if (w.has(k, side) && w.ease(k, side).type === 'B') { const o = w.offset(k, side), y = scaleOf(c); fn(side, X(w.keys[k].t + o.t), y.y(w.val(k) + o.v)); } });
  }
  // The box beside the pointer while dragging: what has changed, and where it is now
  const signed = x => { const r = +x.toFixed(2); return (r > 0 ? '+' : r < 0 ? '\u2212' : '') + Math.abs(r); }, plain = x => signed(x).replace('+', ''), frames = n => ' frame' + (Math.abs(n) === 1 ? '' : 's');
  // On the right, below the buttons: the curves that the selected keyframes belong to
  const WHO = 8; let whoWas = '';
  function whoUI() {
    const el = $('who'), list = S && S.comp ? [...selection().keys()] : []; el.hidden = !list.length; if (!list.length) return;
    const rows = list.slice(0, list.length > WHO ? WHO - 1 : WHO).map(c => [c.color, c.name, (S.layers.find(L => L.id === c.layer) || { name: '' }).name]), more = list.length - rows.length, sig = JSON.stringify([rows, more]);
    if (sig !== whoWas) {
      whoWas = sig; el.textContent = '';
      rows.forEach(([color, name, layer]) => { const q = document.createElement('div'), s = document.createElement('span'), n = document.createElement('b'), l = document.createElement('i'); s.style.background = color; n.textContent = name; l.textContent = layer; q.title = name + ', ' + layer; q.append(s, n, l); el.append(q); });
      if (more) { const q = document.createElement('div'), l = document.createElement('i'); l.textContent = 'and ' + more + ' more'; q.append(l); el.append(q); }
    }
  }
  // After letting go the box with the changes stays for a second and then fades away; a new drag, Escape or undo takes over at once
  let tipTimer = 0, staying = false;
  function stay() {
    if (opt.instant || $('tip').hidden) return; staying = true; clearTimeout(tipTimer);
    tipTimer = setTimeout(() => { $('tip').classList.add('fade'); tipTimer = setTimeout(leave, 400); }, 1000);
  }
  function leave() { clearTimeout(tipTimer); staying = false; $('tip').classList.remove('fade'); dirty = true; }
  function tipUI() {
    whoUI();
    const el = $('tip'), rows = drag && (preview || drag.type === 'work' || drag.slide) && drag.tip; if (rows && staying) leave(); if (!rows && staying) return; el.hidden = !rows; if (!rows) return;
    // [name, what] or [name, where it is now, how much it changed]: the change is green or red
    el.textContent = ''; rows.forEach(r => { const q = document.createElement('div'), turn = x => /[1-9]/.test(x) ? x[0] === '+' ? 'up' : x[0] === '\u2212' ? 'down' : '' : ''; r.forEach((x, i) => { const n = document.createElement(i === 1 ? 'b' : 'i'); n.textContent = x; const m = i && /^(.*\d)(\u202f?(?:\u00b0|%|px|dB|s|F))$/.exec(x); if (m) { const u = document.createElement('u'); u.textContent = m[2]; n.textContent = m[1]; n.append(u); } if (i === (r.length === 3 && r.moved ? 2 : 1) && turn(x)) n.className = turn(x); q.append(n); }); el.append(q); });
    // It waits in the top right corner, and in the bottom right one when the drag comes close to it
    const w = el.offsetWidth, h = el.offsetHeight, x = W - w - 10, top = RULER + 10, low = H - h - 10, mx = C.clamp(mouse.x, AXIS, W), my = C.clamp(mouse.y, RULER, H), away = drag.type === 'field' || drag.type === 'nudge', near = y => !away && mx > x - 24 && my > y - 24 && my < y + h + 24;
    if (away) drag.low = false; // the mouse is not over the graph
    if (near(drag.low ? low : top) && !near(drag.low ? top : low)) drag.low = !drag.low;
    el.style.transform = 'translate(' + x + 'px,' + (drag.low ? low : top) + 'px)';
  }
  const UNIT = { deg: '\u00b0', pct: '%', px: 'px', db: 'dB', s: 's' }, unitIn = c => { const u = UNIT[c.prop.unit] || ''; return u && u !== UNIT.deg ? '\u202f' + u : u; }; // all but the degree sign a little apart from the number
  const FRAME = '\u202fF';
  const moved = (name, now, by, unit = '') => Object.assign([name, plain(now) + unit, signed(by)], { moved: true });
  function keyTip(d, dT, split) {
    const c = d.h.curve, key = c.prop.keys[d.h.k], n = inFrames(dT), many = count(), rows = [];
    if (split) return [['Split', '\u00B1' + Math.abs(n) + frames(n)]];
    const to = c.kind === 'n' && (preview.get(c.uid) || []).find(k => Math.abs(k.t - key.t - dT) < 1e-4 && (!k.dup || k.mark));
    if (to) rows.push(moved('Value', to.v[c.dims[0]], to.v[c.dims[0]] - key.v[c.dims[0]], unitIn(c)));
    rows.push(moved('Time', inFrames(key.t + dT + S.start), n, FRAME));
    if (many > 1) rows.push(['Moving', many + ' keyframes']);
    return rows;
  }
  function fieldTip(sel, field, by) { // a number changed in the top bar or in the list; by: how much was asked for, null when a new number was typed
    const name = /Value/.test(field) ? 'Value' : /Time/.test(field) ? 'Time' : 'Influence', all = [], units = new Set();
    sel.forEach((ks, c) => { const now = Object.assign({}, c, { prop: Object.assign({}, c.prop, { keys: preview.get(c.uid) || c.prop.keys }) }); units.add(name === 'Value' ? unitIn(c) : name === 'Time' ? FRAME : '\u202f%');
      ks.forEach(k => { const a = C.readField(c, k, field, S.fd, S.start), b = field === 'keyTime' && by !== null ? a + by : C.readField(now, k, field, S.fd, S.start); if (a !== null && b !== null) all.push([b, +(b - a).toFixed(2)]); }); });
    if (!all.length) return null; const unit = units.size === 1 ? [...units][0] : ''; if (all.length === 1) return [moved(name, all[0][0], all[0][1], unit)];
    const d = all.map(x => x[1]), same = d.every(x => Math.abs(x - d[0]) < .011), mirrored = d.every(x => Math.abs(Math.abs(x) - Math.abs(d[0])) < .011);
    return [same ? [name, signed(d[0]) + unit] : mirrored ? [name, '\u00B1' + Math.abs(d[0]) + unit] : by !== null ? [name, signed(by) + unit] : [name, plain(all[0][0]) + unit], ['Changing', all.length + (/^key/.test(field) ? ' keyframes' : ' handles')]];
  }
  function handleTip(d) {
    const c = d.h.curve, k = d.h.k, o = d.h.side === 'o', now = Object.assign({}, c, { prop: Object.assign({}, c.prop, { keys: preview.get(c.uid) }) }), f = x => C.readField(now, k, (o ? 'right' : 'left') + x, S.fd, S.start);
    const g = x => C.readField(c, k, (o ? 'right' : 'left') + x, S.fd, S.start), row = (x, unit) => moved(x, f(x), +(f(x) - (+g(x) || 0)).toFixed(2), unit);
    return [row('Value', unitIn(c)), row('Time', FRAME), row('Influence', '\u202f%')];
  }
  let ghost = null; const FADE = 1000; // the curves as they were before a drag; at: when they start to fade
  const haunt = () => { if (drag && (drag.stagger || drag.type === 'retime')) { ghost = null; return; } /* many curves move there at once, the old ones would only be in the way */ remember(preview); };
  const remember = edited => { ghost = { at: 0, list: shown.filter(c => edited.has(c.uid) && c.prop.keys.length).map(c => ({ id: c.id, c, keys: c.prop.keys })) }; };
  /* After deleting keyframes, and after undo and redo, the curve races to its new shape. On its way it leaves five copies behind: each one lights up at the moment the curve passes it, the later the stronger
     (up to half as strong as the curve), and then fades out by itself. */
  const plainly = () => opt.instant || opt.motion === false; // no animations: switched off once, or in the tests
  let sweep = null; let COPIES = 5, RACE = 50, FADING = 300, GLOW = .5; // milliseconds for the curve, milliseconds for a line to fade, how strong the strongest line is
  const sweepAge = () => { if (sweep && (plainly() || performance.now() - sweep.at >= RACE + FADING)) sweep = null; return sweep ? performance.now() - sweep.at : -1; };
  function between(c, old, q) { // the path of a curve on its way: q 0 is the old shape, 1 the new one
    const y = scaleOf(c), keys = keysOf(c); let far = 0; g.beginPath();
    for (let x = AXIS; x <= W + 2; x += 2) { const t = T(x), a = y.y(C.loopedAt(c, old, t)), b = y.y(C.loopedAt(c, keys, t)); far = Math.max(far, Math.abs(b - a)); if (x === AXIS) g.moveTo(x, a + (b - a) * q); else g.lineTo(x, a + (b - a) * q); }
    return far > .5;
  }
  const racing = c => { const age = sweepAge(); if (age < 0 || age >= RACE || !keysOf(c).length) return null; const o = sweep.list.find(x => x.c.id === c.id), f = age / RACE; return o && { old: o.keys, q: 1 - (1 - f) * (1 - f) }; };
  function drawSweep(trace) {
    const age = sweepAge(); if (age < 0) return; dirty = true;
    sweep.list.forEach(o => {
      const c = shown.find(x => x.id === o.c.id) || o.c; g.strokeStyle = c.color;
      if (!keysOf(c).length || c === o.c && !shown.includes(c)) { g.globalAlpha = .6 * GLOW * Math.max(0, 1 - age / FADING); g.lineWidth = 1.2; trace(C.view(o.c, o.keys), scaleOf(c)); g.lineWidth = 1; g.globalAlpha = 1; return; } // nothing left of it
      for (let i = 0; i < COPIES; i++) {
        const q = i / COPIES, since = age - RACE * (1 - Math.sqrt(1 - q)), left = 1 - since / FADING; if (since < 0 || left <= 0) continue; // not passed yet, or gone already
        g.globalAlpha = GLOW * (i + 1) / COPIES * left; if (between(c, o.keys, q)) g.stroke();
      }
      g.globalAlpha = 1;
    });
  }
  function draw() {
    rowsUI();
    dirty = false; tipUI(); const r = devicePixelRatio || 1;
    const all = W + AXIS, high = H + BASE; // with the numbers on the right and at the bottom
    if (cv.width !== Math.round(all * r) || cv.height !== Math.round(high * r)) { cv.width = Math.round(all * r); cv.height = Math.round(high * r); }
    g.setTransform(r, 0, 0, r, 0, 0); g.fillStyle = '#1b1b1b'; g.fillRect(0, 0, all, high); g.font = '11px "Segoe UI",sans-serif'; g.textBaseline = 'middle';
    if (!S || !S.comp) return;
    if (opt.instant) cv.dataset.lines = JSON.stringify(shown.filter(c => c.prop.keys.length).map(c => { const w = C.view(c, c.prop.keys), s = scaleOf(c), line = []; for (let x = AXIS; x < W; x += 6) line.push([x, s.y(C.loopedAt(c, c.prop.keys, T(x)))]); return { name: c.name, keys: w.keys.map((k, i) => [X(k.t), s.y(w.val(i))]), line }; })); // read by the tests
    // The work area (in and out points) is lighter, everything outside it darker
    const inOut = (y, h, out, inside) => { const [t0, t1] = workNow(), a = C.clamp(X(t0), AXIS, W), b = C.clamp(X(t1), AXIS, W); g.fillStyle = out; g.fillRect(AXIS, y, W - AXIS, h); g.fillStyle = inside; g.fillRect(a, y, b - a, h); };
    inOut(RULER, H - RULER, '#151515', '#1c1c1c');
    const lines = boxMarks(), span = (level, at, a, b) => { // what is left of a grid line between a and b: it opens behind the lines around the transform box
      const out = []; let from = a; lines.map(l => level ? l : [l[1], l[0], l[3], l[2]]).filter(l => Math.abs(l[1] - l[3]) < .5 && Math.abs(l[1] - at) < 3.5).map(l => [Math.min(l[0], l[2]), Math.max(l[0], l[2])]).sort((p, q) => p[0] - q[0]).forEach(([u, v]) => { if (Math.min(u, b) > from) out.push([from, Math.min(u, b)]); from = Math.max(from, v); });
      if (b > from) out.push([from, b]); return out;
    }, row = y => span(true, y + .5, AXIS, W).forEach(([a, b]) => g.fillRect(a, y, b - a, 1));
    const fd = S.fd, off = S.start || 0, framePx = (W - AXIS) / (V.t1 - V.t0) * fd, valuePx = (H - RULER) / (V.v1 - V.v0), lanes = opt.stacked ? shown.filter(c => c.prop.keys.length) : null, whole = opt.relative && !lanes ? 100 : 0;
    const q = C.timeGrid(1 / fd, (V.t0 + off) / fd, (V.t1 + off) / fd, framePx), labels = [], yAt = v => Math.round(H - (v - V.v0) * valuePx) + .5;
    const shade = k => { const c = Math.round(29 + 28 * k); return 'rgb(' + c + ',' + c + ',' + c + ')'; }; // from barely lighter than the background to clearly there
    g.lineWidth = 1; g.globalCompositeOperation = 'lighten'; if (!lanes) { // where lines cross, the clearer one stays whole
      const v = C.valueGrid(V.v0, V.v1, valuePx); v.levels.forEach(l => { g.strokeStyle = shade(l.strength); g.beginPath(); l.lines.forEach(n => { const y = yAt(n); span(true, y, AXIS, W).forEach(([a, b]) => { g.moveTo(a, y); g.lineTo(b, y); }); }); g.stroke(); });
      v.numbers.forEach(([n, alpha]) => labels.push([n, yAt(n), undefined, alpha]));
    }
    if (whole && !labels.some(l => Math.abs(l[0] - 100) < 1e-6)) { // zoomed far out: 100 % keeps its number and its neighbours make room
      const y = yAt(100); for (let i = labels.length - 1; i >= 0; i--) if (labels[i][0] && Math.abs(labels[i][1] - y) < 13) labels.splice(i, 1);
      if (!labels.some(l => Math.abs(l[1] - y) < 11)) labels.push([100, y]);
    }
    const ticks = [], lineAt = f => Math.round(X(f * fd - off)) + .5;
    // wider levels go over finer ones
    q.levels.forEach(l => { g.strokeStyle = shade(l.strength); g.beginPath(); l.lines.forEach(f => { const x = lineAt(f); span(false, x, RULER, H).forEach(([a, b]) => { g.moveTo(x, a); g.lineTo(x, b); }); }); g.stroke(); });
    g.globalCompositeOperation = 'source-over'; q.numbers.forEach(([f, alpha]) => ticks.push([f, lineAt(f), alpha]));
    if (lanes) { // the strips: a lighter band each, the real lowest and highest value beside it, and a line at zero
      g.fillStyle = 'rgba(12,12,12,.55)'; g.fillRect(AXIS, RULER, W - AXIS, H - RULER); g.save(); g.beginPath(); g.rect(AXIS, RULER, W - AXIS, H - RULER); g.clip();
      lanes.forEach(c => {
        const s = scaleOf(c), v = y => s.v(y), [from, to] = strip(c), pad = (to - from) / 112 * 6, top = from + pad, low = to - pad, tall = low - top; if (low < RULER - pad || top > H + pad) return;
        g.fillStyle = 'rgba(255,255,255,.055)'; g.fillRect(AXIS, top - pad, W - AXIS, tall + 2 * pad); g.fillStyle = c.color; g.globalAlpha = .8; g.fillRect(AXIS, top - pad, 2, tall + 2 * pad); g.globalAlpha = 1;
        const hi = v(top), lo = v(low), tiny = (hi - lo) * 1e-6, zero = lo < -tiny && hi > tiny ? s.y(0) : null; g.fillStyle = '#2b2b2b'; for (let i = 0; i <= 2; i++) row(Math.round(low - tall * i / 2));
        if (zero !== null) { g.fillStyle = ZERO; row(Math.round(zero)); }
        const put = (n, y) => { if (labels.every(l => l[2] !== c.id || Math.abs(l[1] - y) > 12)) labels.push([Math.abs(n) < 1e-9 ? 0 : +n.toPrecision(5), y, c.id]); }; if (tall < 13) put((hi + lo) / 2, (top + low) / 2); else { put(hi, top); put(lo, low); if (zero !== null) put(0, zero); if (tall > 60) put((hi + lo) / 2, (top + low) / 2); }
        if (tall > 30) { const L = S.layers.find(l => l.id === c.layer); g.textAlign = 'left'; g.globalAlpha = .85; g.fillStyle = c.color; g.fillText(c.name, AXIS + 9, top + 8); const w = g.measureText(c.name).width; g.fillStyle = '#8a8a8a'; if (L) g.fillText(L.name, AXIS + 16 + w, top + 8); g.globalAlpha = 1; }
      });
      g.restore();
    } else if (opt.relative) { // every curve lives between 0 and 100 %, so everything above and below steps back
      const at = v => C.clamp(H - (v - V.v0) / (V.v1 - V.v0) * (H - RULER), RULER, H), top = at(100), low = at(0);
      g.fillStyle = 'rgba(12,12,12,.55)'; g.fillRect(AXIS, RULER, W - AXIS, top - RULER); g.fillRect(AXIS, low, W - AXIS, H - low);
      g.fillStyle = '#505050'; [top, low].forEach(y => { if (y > RULER && y < H) row(Math.round(y)); });
    }
    if (!lanes) { const y = yAt(0); if (y > RULER && y < H) { g.fillStyle = ZERO; row(Math.round(y - .5)); } } // positive above, negative below
    g.save(); g.beginPath(); g.rect(AXIS, RULER, W - AXIS, H - RULER); g.clip();
    if (drag && drag.stagger) drawLean(); else { drawFrame(true); if (opt.instant) cv.dataset.lean = ''; } // the transform box lies on the grid, behind the curves; only its anchor is on top
    const sel = selection();
    const trace = (w, y) => { // the path of a curve, from its first to its last keyframe
      const last = w.n - 1; g.beginPath(); g.moveTo(X(w.keys[0].t), y.y(w.val(0)));
      for (let k = 0; k < last; k++) {
        const b = w.bezier(k), x1 = X(w.keys[k + 1].t), y1 = y.y(w.val(k + 1));
        if (b) g.bezierCurveTo(X(b[2]), y.y(b[3]), X(b[4]), y.y(b[5]), x1, y1); else { g.lineTo(x1, y.y(w.val(k))); g.lineTo(x1, y1); }
      }
      g.stroke();
    };
    // Before the first and after the last keyframe: a level line, or the loop
    const beyond = (c, w, y) => [false, true].forEach(after => {
      const last = w.n - 1, end = after ? last : 0, t0 = w.keys[0].t, t1 = w.keys[last].t, D = t1 - t0, x = X(w.keys[end].t), edge = after ? W : AXIS, type = (c.prop.loop || [])[after ? 1 : 0], wide = X(D) - X(0);
      if (after ? x > W : x < AXIS) return; g.beginPath(); g.moveTo(x, y.y(w.val(end)));
      if (!type || last < 1 || D < 1e-6 || (type !== 'continue' && wide < 3)) { const at = y.y(w.val(end)); g.globalAlpha = .35; g.beginPath(); span(true, at, Math.min(x, edge), Math.max(x, edge)).forEach(([a, b]) => { g.moveTo(a, at); g.lineTo(b, at); }); return g.stroke(); }
      g.globalAlpha = .5; g.lineWidth = 1.2;
      if (type === 'continue') g.lineTo(edge, y.y(w.val(end) + (T(edge) - w.keys[end].t) * C.endSpeed(w, after)));
      else for (let n = Math.max(1, Math.floor((after ? AXIS - x : x - W) / wide)); (n - 1) * wide < Math.abs(edge - x); n++) {
        const r = C.loopRound(type, after, n, t0, t1, w.val(0), w.val(last)), put = (t, v) => [X(r.t(t)), y.y(r.v(v))], line = (t, v) => g.lineTo(...put(t, v)), fromStart = after !== r.back;
        if (fromStart) line(t0, w.val(0)); else line(t1, w.val(last));
        for (let i = 0; i < last; i++) { // forwards, or backwards when the round is drawn from its end
          const k = fromStart ? i : last - 1 - i, b = w.bezier(k), a = [w.keys[k].t, w.val(k)], z = [w.keys[k + 1].t, w.val(k + 1)];
          if (!b) { line(...(fromStart ? [z[0], a[1]] : [z[0], a[1]])); line(...(fromStart ? z : a)); }
          else if (fromStart) g.bezierCurveTo(...put(b[2], b[3]), ...put(b[4], b[5]), ...put(...z)); else g.bezierCurveTo(...put(b[4], b[5]), ...put(b[2], b[3]), ...put(...a));
        }
      }
      g.stroke(); g.lineWidth = 1;
    });
    // While something is being dragged, a faint dashed copy shows where each changed curve was. After letting go it fades away.
    if (drag && preview) haunt(); else if (ghost && (busy || settling || !ghost.at)) ghost.at = performance.now(); // the second starts when After Effects is done with the change
    const left = !ghost ? 0 : drag && preview ? 1 : 1 - (performance.now() - ghost.at) / FADE; if (left <= 0 || (opt.instant && !drag)) ghost = null; // stays also with the other animations off
    if (ghost) ghost.list.forEach(o => {
      const c = shown.find(x => x.id === o.id) || o.c, w = C.view(c, o.keys), y = scaleOf(c); // o.c: after deleting all its keyframes
      g.strokeStyle = c.color; g.globalAlpha = .45 * left; g.lineWidth = .8; g.setLineDash([3, 2]); trace(w, y); g.setLineDash([]);
      w.keys.forEach((key, k) => g.strokeRect(X(key.t) - 3, y.y(w.val(k)) - 3, 6, 6)); g.globalAlpha = 1; g.lineWidth = 1;
    });
    if (ghost && !drag) dirty = true; // keep drawing until it is gone
    drawSweep(trace);
    shown.forEach(c => {
      const w = C.view(c, keysOf(c)), y = scaleOf(c), last = w.n - 1; if (last < 0) return;
      const way = racing(c); if (way) { g.strokeStyle = c.color; g.lineWidth = 1.6; between(c, way.old, way.q); g.stroke(); g.lineWidth = 1; return; }
      g.strokeStyle = c.color; if (lanes) { const [top, low] = strip(c); g.save(); g.beginPath(); g.rect(AXIS, top, W - AXIS, low - top); g.clip(); beyond(c, w, y); g.restore(); g.globalAlpha = 1; } else beyond(c, w, y); // a loop that climbs stays out of the other strips
      g.globalAlpha = 1; g.lineWidth = 1.6; trace(w, y); g.lineWidth = 1;
    });
    meets(sel); const part = partNow(), turn = angleNow(); if (opt.instant) { cv.dataset.part = part; cv.dataset.angle = turn ? part : ''; }
    shown.forEach(c => {
      const keys = keysOf(c), w = C.view(c, keys), y = scaleOf(c), idx = sel.get(c) || [], way = racing(c); // keyframes ride along on a racing curve
      keys.forEach((key, k) => {
        const x = X(key.t), end = y.y(w.val(k)), from = way && y.y(C.loopedAt(c, way.old, key.t)), yy = way ? from + (end - from) * way.q : end, on = C.isPicked(keys, key, idx) && idx.length > 0; if (x < AXIS - 400 || x > W + 400) return;
        if (on && !way && !retiming && !(drag && drag.stagger)) handles(c, w, k, (side, hx, hy) => {
          const here = part === side && !turn; if (turn && part === side) wedge(x, yy, hx, hy, SIDE[side], w.offset(k, side).v); g.globalAlpha = part && part !== 'key' && part !== side ? .3 : 1;
          g.strokeStyle = here ? SIDE[side] : '#9a9a9a'; g.lineWidth = here ? 2 : 1; g.beginPath(); g.moveTo(x, yy); g.lineTo(hx, hy); g.stroke(); g.lineWidth = 1;
          if (here) { g.globalAlpha = .3; g.fillStyle = SIDE[side]; g.beginPath(); g.arc(hx, hy, 8, 0, 7); g.fill(); g.globalAlpha = 1; }
          g.fillStyle = SIDE[side]; g.beginPath(); g.arc(hx, hy, here ? 4.5 : 3.2, 0, 7); g.fill(); g.globalAlpha = 1;
        });
        if (on && part === 'key') { g.fillStyle = 'rgba(255,255,255,.28)'; g.fillRect(x - 7, yy - 7, 14, 14); }
        g.fillStyle = on ? '#fff' : c.color; g.strokeStyle = '#111'; g.beginPath(); g.rect(x - 3.25, yy - 3.25, 6.5, 6.5); g.fill(); g.stroke();
      });
    });
    drawRetime(); if (!(drag && drag.stagger)) drawFrame(false);
    if (drag && drag.type === 'box') { g.fillStyle = 'rgba(74,163,255,.15)'; g.strokeStyle = BLUE; g.fillRect(drag.x, drag.y, mouse.x - drag.x, mouse.y - drag.y); g.strokeRect(drag.x + .5, drag.y + .5, mouse.x - drag.x, mouse.y - drag.y); }
    g.restore();
    // Numbers all around: time at the top and bottom, values on the left and right
    g.fillStyle = '#242424'; g.fillRect(0, 0, all, RULER); g.fillRect(0, H, all, BASE); g.fillRect(0, RULER, AXIS, H); g.fillRect(W, RULER, AXIS, H);
    inOut(0, RULER, '#1e1e1e', '#292929'); inOut(H, BASE, '#1e1e1e', '#292929');
    // Close to the top and bottom the numbers fade a little.
    const tall = H - RULER, calm = (y, zone) => { const k = C.clamp(Math.min(y - RULER, H - y) / zone, 0, 1); return lanes ? 1 : k * k * (3 - 2 * k); };
    labels.forEach(([v, y, , alpha = 1]) => { if (y <= RULER + 6 || y > H) return; const s = num(v, lanes ? 2 : 4) + (whole ? '%' : ''), k = calm(y, Math.min(95, tall * .24)); g.globalAlpha = (.3 + .7 * k) * alpha; g.fillStyle = SIGN(v); g.textAlign = 'right'; g.fillText(s, AXIS - 6, y); g.textAlign = 'left'; g.fillText(s, W + 6, y); }); g.globalAlpha = 1; g.font = '11px "Segoe UI",sans-serif';
    g.save(); g.beginPath(); g.rect(AXIS, 0, W - AXIS, high); g.clip(); g.fillStyle = '#999'; g.textAlign = 'left';
    ticks.forEach(([f, x, alpha]) => { if (x < AXIS) return; const s = Math.round(f), e = C.clamp(Math.min(x - AXIS, W - x) / Math.min(95, (W - AXIS) * .24), 0, 1); g.globalAlpha = (.3 + .7 * e * e * (3 - 2 * e)) * alpha; g.fillText(s, x + 3, RULER / 2); g.fillRect(x, RULER - 6, 1, 6); g.fillText(s, x + 3, H + BASE / 2 + 1); g.fillRect(x, H, 1, 6); }); g.globalAlpha = 1;
    g.restore();
    workNow().forEach((t, i) => { const x = Math.round(X(t)), way = i ? -1 : 1, on = drag ? drag.type === 'work' && drag.side === i : edge === i; if (x < AXIS || x > W) return; g.fillStyle = on ? '#fff' : '#b4b4b4'; [[0, 9], [H + BASE - 9, 9]].forEach(([y, h]) => { g.beginPath(); g.moveTo(x, y); g.lineTo(x + 7 * way, y); g.lineTo(x + 7 * way, y + h - 4); g.lineTo(x, y + h); g.fill(); }); });
    const cx = Math.round(X(shownTime())) + .5; if (opt.instant) cv.dataset.cti = cx;
    if (cx >= AXIS && cx <= W + 1) { g.strokeStyle = BLUE; g.beginPath(); g.moveTo(cx, RULER); g.lineTo(cx, high); g.stroke(); g.fillStyle = BLUE; g.beginPath(); g.moveTo(cx - 6, 8); g.lineTo(cx + 6, 8); g.lineTo(cx + 6, 16); g.lineTo(cx, RULER); g.lineTo(cx - 6, 16); g.fill(); }
  }
  let frameAt = performance.now(), stalled = false;
  function loop() { frameAt = performance.now(); stalled = false; motion(); if (dirty) draw(); requestAnimationFrame(loop); }
  // Inside After Effects the browser can stop handing out frames, for example while only the keyboard is used. Draw anyway.
  function paint() { draw(); cv.style.opacity = cv.style.opacity === '1' ? '0.999' : '1'; } // the tiny change makes the browser show the new picture
  setInterval(() => {
    if (performance.now() - frameAt < 80) return; motion(); if (!dirty) return;
    if (!stalled) { stalled = true; Boot.note('screen updates paused, drawing directly'); }
    paint();
  }, 40);


  // ---------- hit testing ----------
  const outside = (x, y) => x > W || y > H; // over the numbers on the right or at the bottom
  function hitHandle(x, y) {
    if (outside(x, y)) return null;
    let best = null, d = 9;
    selection().forEach((ks, c) => { const w = C.view(c, c.prop.keys); ks.forEach(k => handles(c, w, k, (side, hx, hy) => { const q = Math.hypot(hx - x, hy - y); if (q < d) { d = q; best = { curve: c, k, side }; } })); });
    return best && { hit: best, d };
  }
  function hitKey(x, y) {
    if (outside(x, y)) return null;
    let best = null, d = 9;
    shown.forEach(c => { const w = C.view(c, c.prop.keys), s = scaleOf(c), on = selIdx(c); w.keys.forEach((key, k) => { const q = Math.hypot(X(key.t) - x, s.y(w.val(k)) - y) - (on.includes(k) ? .5 : 0); if (q < d) { d = q; best = { curve: c, k }; } }); });
    return best && { hit: best, d };
  }
  function hitCurve(x, y) { // nearest point on any visible curve, for adding a keyframe
    let best = null, d = 8;
    if (x < AXIS || y < RULER || outside(x, y)) return null;
    shown.forEach(c => { if (c.kind === 't') return; const s = scaleOf(c); for (let q = -8; q <= 8; q += 2) { const r = Math.hypot(q, s.y(C.valueAt(c, c.prop.keys, T(x + q))) - y); if (r < d) { d = r; best = { curve: c, t: T(x + q) }; } } });
    return best;
  }
  function crosses(c, x0, x1, y0, y1) { // does the line of this curve, as it is drawn, run through the box?
    if (!c.prop.keys.length) return false; const s = scaleOf(c), ks = c.prop.keys, [top, low] = opt.stacked ? strip(c) : [-Infinity, Infinity], yy = x => { const t = T(x), y = s.y(C.loopedAt(c, ks, t)); return (y < top || y > low) && (t < ks[0].t || t > ks[ks.length - 1].t) ? NaN : y; }; x0 = Math.max(x0, AXIS); x1 = Math.min(x1, W);
    for (let x = x0, was = null; x <= x1; x++) { const y = yy(x), from = was === null || isNaN(was) ? y : was, a = Math.min(from, y), b = Math.max(from, y); if (b >= y0 && a <= y1) return true; was = y; }
    return false;
  }
  // Where keyframes may stand: on whole frames, or with "Between frames" on almost anywhere, in twentieths of a frame (never closer than After Effects can tell apart)
  const step = () => opt.free ? S.fd / C.clamp(Math.floor(S.fd / .0012), 1, 20) : S.fd, onGrid = t => Math.round((t + S.start) / step()) * step() - S.start, wayOf = t => Math.round(t / step()) * step(), inFrames = t => Math.round(t / S.fd * 100) / 100, timeStep = n => opt.free ? wayOf(n * S.fd) / S.fd : Math.round(n);
  // ---------- transform box ----------
  /* ---------- retime ----------
     With the tool on, the selected keyframes get a line at their start and end. Ctrl+click in between adds a line, Ctrl+click on one takes it away, dragging one retimes both sides of it.
     The middle of a line is thicker: that part takes the keyframes along. The thin part above and below it only moves the line itself.
     The lines belong to where the selected keyframes are, so undo brings back the lines as well. */
  let retiming = false, ghostLine = null, over = false; /* over: the mouse is in the graph */ const cuts = new Map(), GOLD = '#ffd34d';
  const spot = sel => [...sel].map(([c, ks]) => c.id + ':' + ks.map(k => c.prop.keys[k].t.toFixed(3))).join('|');
  function linesOf(sel) { // null when there is nothing to retime
    let lo = Infinity, hi = -Infinity; sel.forEach((ks, c) => ks.forEach(k => { lo = Math.min(lo, c.prop.keys[k].t); hi = Math.max(hi, c.prop.keys[k].t); })); if (!(hi - lo > step() * .5)) return null;
    const key = spot(sel); if (!cuts.has(key)) cuts.set(key, [lo, hi]); return cuts.get(key);
  }
  function setRetime(on) {
    if (on && !(S && S.comp && linesOf(selection()))) { retiming = false; toggles(); return Boot.say('Select the keyframes to retime first, at least two at different times. Ctrl+A selects everything in the graph.'); }
    retiming = on; cuts.clear(); ghostLine = null; cv.style.cursor = ''; hot = ''; warm = false; if (on) Boot.say('Ctrl+click adds a line, or takes one away. Drag its thick middle to retime, or a thin end to move only the line.'); toggles(); refresh();
  }
  const thick = () => [RULER + (H - RULER) * .34, RULER + (H - RULER) * .66], inThick = y => { const [a, b] = thick(); return y >= a && y <= b; };
  function hitLine(l, x) { let best = -1, d = 7; l.forEach((t, n) => { const r = Math.abs(X(t) - x); if (r < d) { d = r; best = n; } }); return best; }
  function newLine(sel, l, x) { // on a keyframe close by, otherwise on the nearest frame; null too close to another line
    let t = onGrid(T(x)), d = 8; sel.forEach((ks, c) => ks.forEach(k => { const q = c.prop.keys[k].t, r = Math.abs(X(q) - x); if (r < d) { d = r; t = q; } }));
    return t > l[0] + step() * .5 && t < l[l.length - 1] - step() * .5 && l.every(q => Math.abs(q - t) > step() * .5) ? t : null;
  }
  function pressRetime(x, y, e) { // true when the press belongs to the tool
    const sel = selection(), l = linesOf(sel); if (!l) return false; const near = hitLine(l, x); let n = near;
    if (n < 0) {
      if (x < X(l[0]) || x > X(l[l.length - 1])) return false; if (!e.ctrlKey) return true; // a plain click between the lines does nothing, so the selection is not lost by accident
      const t = newLine(sel, l, x); if (t === null) return true; l.push(t); l.sort((a, b) => a - b); n = l.indexOf(t);
    } else if (e.ctrlKey) { if (n > 0 && n < l.length - 1) l.splice(n, 1); ghostLine = null; refresh(); return true; }
    ghostLine = null; drag = { type: 'retime', slide: near < 0 || !inThick(y), n, x, grab: X(l[n]) - x, sel, from: l.slice(), to: l.slice(), room: C.retimeRoom(sel, l, n, step()) }; frozen = new Map(shown.map(c => [c.id, rangeNow(c)])); refresh(); return true;
  }
  function dragRetime(d, p) {
    if (!d.go && Math.abs(p.x - d.x) < 3) return; d.go = true; const n = d.n, was = d.from[n], g = step(), up = t => Math.ceil((t + S.start) / g - 1e-4) * g - S.start, down = t => Math.floor((t + S.start) / g + 1e-4) * g - S.start;
    let t = onGrid(T(C.clamp(p.x, AXIS, W) + d.grab)); if (d.room[0] > -Infinity) t = Math.max(t, Math.min(was, up(d.room[0]))); if (d.room[1] < Infinity) t = Math.min(t, Math.max(was, down(d.room[1])));
    d.to = d.from.slice(); d.to[n] = t; const move = inFrames(t - was); preview = move ? C.retimeKeys(d.sel, d.from, d.to, g, S.start) : null;
    const part = i => plain(Math.round((d.to[i + 1] - d.to[i]) / (d.from[i + 1] - d.from[i]) * 100)) + '\u202f%'; d.tip = [moved('Line', (t + S.start) / S.fd, move)];
    if (n) d.tip.push(['Before it', part(n - 1)]); if (n < d.from.length - 1) d.tip.push(['After it', part(n)]);
  }
  function slideLine(d, p) { // only the line: it catches on keyframes close by, and stays between its neighbours
    if (!d.go && Math.abs(p.x - d.x) < 3) return; d.go = true; const n = d.n, x = C.clamp(p.x, AXIS, W) + d.grab, g = step(), a = n ? d.from[n - 1] + g : -Infinity, b = n < d.from.length - 1 ? d.from[n + 1] - g : Infinity;
    let t = onGrid(T(x)), far = 7; d.sel.forEach((_, c) => c.prop.keys.forEach(k => { const r = Math.abs(X(k.t) - x); if (r < far && k.t >= a && k.t <= b) { far = r; t = k.t; } }));
    d.to = d.from.slice(); d.to[n] = C.clamp(t, a, b); d.tip = [moved('Line', inFrames(d.to[n] + S.start), inFrames(d.to[n] - d.from[n]), FRAME)];
  }
  function endRetime(d) {
    if (d.slide) { const l = linesOf(d.sel); if (d.go && l) l[d.n] = d.to[d.n]; frozen = null; return refresh(); }
    if (!preview) { frozen = null; return refresh(); }
    const after = timesAfter(preview), sel = new Map([...d.sel.keys()].map(c => [c, after.get(c.id) || []])); cuts.set([...sel].map(([c, ts]) => c.id + ':' + ts.map(t => t.toFixed(3))).join('|'), d.to); return write(preview, 'Retime keyframes', after);
  }
  function drawRetime() {
    if (opt.instant) cv.dataset.retime = ''; if (!retiming) return; const d = drag && drag.type === 'retime' ? drag : null, l = d ? d.to : busy || settling ? (cuts.get([...cuts.keys()].pop())) : linesOf(selection()); if (!l) return;
    const a = X(l[0]), b = X(l[l.length - 1]), at = d ? d.n : ghostLine === null ? hitLine(l, mouse.x) : -1, off = !d && ctrlOver && at > 0 && at < l.length - 1; // off: a click takes this one away
     g.save(); g.fillStyle = 'rgba(255,211,77,.025)'; g.fillRect(a, RULER, b - a, H - RULER); g.strokeStyle = g.fillStyle = GOLD;
    const line = (t, alpha, width, dash) => { const x = Math.round(X(t)) + .5; g.globalAlpha = alpha; g.lineWidth = width; g.setLineDash(dash || []); g.beginPath(); g.moveTo(x, RULER); g.lineTo(x, H); g.stroke(); g.setLineDash([]); return x; };
    if (d && d.go) line(d.from[d.n], .3, 1, [3, 4]); if (ghostLine !== null && !d) line(ghostLine, .28, 1, [4, 4]);
    l.forEach((t, n) => { const edge = !n || n === l.length - 1, x = line(t, n === at ? .7 : edge ? .22 : .4, 1); const [y0, y1] = thick(), mid = n === at && (d ? !d.slide : inThick(mouse.y)); g.globalAlpha = mid ? .8 : edge ? .35 : .5; g.lineWidth = 3; g.lineCap = 'round'; g.beginPath(); g.moveTo(x, y0); g.lineTo(x, y1); g.stroke(); g.lineCap = 'butt'; g.globalAlpha = n === at ? .7 : edge ? .22 : .4; [RULER + 5, H - 5].forEach(y => { g.beginPath(); g.moveTo(x, y - 4); g.lineTo(x + 4, y); g.lineTo(x, y + 4); g.lineTo(x - 4, y); g.fill(); }); });
    // Arrow tips on both sides of the line under the mouse: it can go left and right. Drawn here, because another mouse cursor would flicker
    const on = at >= 0 && (d || (mouse.y >= RULER && mouse.y <= H && over)); if (on) {
      const x = Math.round(X(l[at])) + .5, y = C.clamp(mouse.y - 12, RULER + 22, H - 22); g.globalAlpha = 1; g.lineCap = g.lineJoin = 'round';
      [['#1b1b1b', 3.6, 1], [GOLD, 1.2, .8]].forEach(([colour, wide, alpha]) => { g.globalAlpha = alpha; g.strokeStyle = colour; g.lineWidth = wide; if (off) { g.beginPath(); g.moveTo(x + 7, y - 4); g.lineTo(x + 15, y + 4); g.moveTo(x + 15, y - 4); g.lineTo(x + 7, y + 4); g.stroke(); } else [-1, 1].forEach(s => { g.beginPath(); g.moveTo(x + s * 6, y - 4); g.lineTo(x + s * 10, y); g.lineTo(x + s * 6, y + 4); g.stroke(); }); });
    }
    g.restore(); if (opt.instant) { cv.dataset.retime = JSON.stringify(l.map(X)); cv.dataset.arrows = on ? (off ? 'x' : '') + at : ''; }
  }
  /* Where a click would put a line; true while the mouse is in the tool's area. The mouse stays the plain arrow there: After Effects sets it back to the arrow at every check,
     so any other one would flicker. The line under it getting thicker, or the dashed one, shows what a click does. */
  let ctrlOver = false; // Ctrl is held: a click adds or removes a line
  function overRetime(p, ctrl) {
    ctrlOver = ctrl;
    const sel = selection(), l = p.y >= RULER && p.y <= H && linesOf(sel), was = ghostLine; ghostLine = null; dirty = true; if (!l) return false; if (hitLine(l, p.x) >= 0) return true;
    if (p.x < X(l[0]) || p.x > X(l[l.length - 1])) return false; if (ctrl) ghostLine = newLine(sel, l, p.x); return true;
  }
  // Around two or more selected keyframes. Its grips stretch them, handles included; the anchor is the point that stays put while Ctrl is held.
  const pivot = { x: .5, y: .5 }, LEAST = 22, AWAY = 11, gap = o => o.sx && o.sy ? 8 : AWAY, near = (a, b, d) => Math.abs(a - b) < d; // pivot: where the anchor is inside the box, from top left to bottom right. LEAST: the box lies exactly on the keyframes, but never gets thinner than this, or its points would sit on top of each other. AWAY: the points can be grabbed around a spot this far outside it, a little closer at the corners
  function frame() {
    if (!opt.transform || retiming || !S || !S.comp) return null;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, n = 0, tall = false;
    selection().forEach((ks, c) => { const keys = keysOf(c), w = C.view(c, keys), s = scaleOf(c); if (c.kind === 'n') tall = true; keys.forEach((key, k) => {
      if (!C.isPicked(keys, key, ks)) return; const x = X(key.t), y = s.y(w.val(k)); n++; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }); });
    if (n < 2) return null;
    const q = { x0, x1, y0, y1, wide: x1 - x0 > 1, tall: tall && y1 - y0 > 1, ox: Math.max(0, (LEAST - x1 + x0) / 2), oy: Math.max(0, (LEAST - y1 + y0) / 2) }; q.many = groups(selection()).n > 1; q.rows = groups(movable(selection())).n > 1; q.px = x0 + (x1 - x0) * pivot.x; q.py = y0 + (y1 - y0) * pivot.y; return q;
  }
  // What a stagger spreads out, from top to bottom: the layers in their order, or with a single layer its parameters
  const movable = sel => new Map([...sel].filter(([c]) => c.kind === 'n')); // what can go up and down
  function groups(sel) {
    const at = new Map(S.layers.map(L => [L.id, L.i])), layers = [...new Set([...sel.keys()].map(c => c.layer))].sort((a, b) => at.get(a) - at.get(b)), by = layers.length > 1 ? c => c.layer : c => c.uid;
    const list = layers.length > 1 ? layers : [...new Set(curves.filter(c => sel.has(c)).map(by))]; return { n: list.length, of: c => list.indexOf(by(c)), what: layers.length > 1 ? 'layer' : 'parameter' };
  }
  function grips(q) { // sx, sy: which side it pulls, -1 for left or top
    const out = []; for (const sx of [-1, 0, 1]) for (const sy of [-1, 0, 1]) {
      if ((!sx && !sy) || (sx && !q.wide && (sy || !q.rows)) || (sy && !q.tall && (sx || !q.many))) continue;
      out.push({ sx, sy, flat: sy ? !q.tall : !q.wide, many: !sx ? q.many : !sy && q.rows, ex: sx ? (sx < 0 ? q.x0 - q.ox : q.x1 + q.ox) : (q.x0 + q.x1) / 2, ey: sy ? (sy < 0 ? q.y0 - q.oy : q.y1 + q.oy) : (q.y0 + q.y1) / 2 });
    } out.forEach(o => { o.x = o.ex + o.sx * gap(o); o.y = o.ey + o.sy * gap(o); }); return out; // ex, ey: the spot on the box itself
  }
  /* Boxes with numbers and the graph point at each other: with the mouse on a box, or while its numbers are being changed, that handle stands out in the graph;
     with the mouse on a handle in the graph, its box lights up. */
  const PARTS = { leftBox: 'i', keyBox: 'key', rightBox: 'o' }; let overBox = '', overField = '';
  const partOf = f => /^left/.test(f) ? 'i' : /^right/.test(f) ? 'o' : 'key';
  function partNow() {
    const a = document.activeElement; if (drag) return drag.type === 'field' ? partOf(drag.field) : '';
    return overBox || (a && /^f_/.test(a.id) ? partOf(a.id.slice(2)) : '');
  }
  const angleNow = () => { // the value of a handle is its angle
    const a = document.activeElement, f = drag ? drag.type === 'field' ? drag.field : '' : overBox ? overField : a && /^f_/.test(a.id) ? a.id.slice(2) : ''; return /^(left|right)Value$/.test(f);
  };
  // A faint wedge between level and the handle
  function wedge(x, y, hx, hy, colour, v) { // v: the handle's Value, as its box shows it
    const long = Math.hypot(hx - x, hy - y); if (long < 6) return;
    const way = hx < x ? -1 : 1, level = Math.abs(v) < .005, least = Math.abs(hx - x) * .09; if (!level && Math.abs(hy - y) < least) hy = y - Math.sign(v) * least; // a small angle is drawn wide enough to be seen
    const r = C.clamp(long * .6, 14, 40), a = Math.atan2(hy - y, hx - x), flat = way < 0 ? Math.PI : 0, up = way < 0 ? hy >= y : hy < y;
    g.save(); g.fillStyle = g.strokeStyle = colour; g.lineWidth = 1;
    if (opt.instant) cv.dataset.level = level ? 1 : '';
    if (level) { // nothing between level and the handle: the sign for a right angle, against an upright line
      const q = 11 * way; g.globalAlpha = .15; g.fillRect(x, y, q, -11);
      g.globalAlpha = .6; g.beginPath(); g.moveTo(x, y - 11); g.lineTo(x + q, y - 11); g.lineTo(x + q, y); g.stroke();
      g.globalAlpha = .45; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(x, y); g.lineTo(x, y - 38); g.stroke(); return g.restore();
    }
    g.globalAlpha = .15; g.beginPath(); g.moveTo(x, y); g.arc(x, y, r, flat, a, up); g.fill();
    g.globalAlpha = .55; g.beginPath(); g.arc(x, y, r, flat, a, up); g.stroke();
    g.globalAlpha = .4; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(x, y); g.lineTo(x + way * (r + 18), y); g.stroke(); g.restore();
  }
  function light(part) { Object.keys(PARTS).forEach(id => $(id).classList.toggle('lit', PARTS[id] === part)); }
  Object.keys(PARTS).forEach(id => { $(id).addEventListener('mouseenter', () => { overBox = PARTS[id]; dirty = true; }); $(id).addEventListener('mouseleave', () => { overBox = ''; dirty = true; }); });
  ['focusin', 'focusout'].forEach(n => $('fields').addEventListener(n, () => { dirty = true; }));
  /* The point of the box the mouse is on, and whether it is on the anchor. Whatever the mouse is on holds on for a few more pixels, so the cursor never flips back and forth at an edge;
     a click asks the same way, so it always does what the cursor shows. */
  let hot = '', warm = false; const isHot = o => hot === o.sx + ',' + o.sy;
  // A point of the box or a keyframe or handle close to it: the nearest one
  const first = (grip, hk, hh) => { if (!grip) return false; const d = grip.d - (isHot(grip) ? 4 : 0); return !(hk && hk.d <= d) && !(hh && hh.d <= d); };
  function hitGrip(x, y) {
    const q = !outside(x, y) && x >= AXIS && y >= RULER && frame(); if (!q) return null;
    let best = null, d = Infinity; const dots = dotsNow(); grips(q).forEach(o => { const MARK = markAt([o.ex, o.ey], dots), near2 = o.sx && o.sy ? Math.min(...waysOf(o).map(([a, b]) => { const u = C.clamp((x - o.ex) * a + (y - o.ey) * b, MARK[0], MARK[1]); return Math.hypot(x - o.ex - a * u, y - o.ey - b * u); })) + 1.5 : Infinity, r = Math.min(near2, Math.max(Math.abs(o.x - x), Math.abs(o.y - y))); const held = isHot(o) ? 2 : 0; if (r < gap(o) + 2 + held && r - held < d) { d = r - held; best = o; best.d = r; best.far = Math.min(near2, Math.hypot(o.x - x, o.y - y)); } }); // the one under the mouse holds on a little longer, so the cursor stays calm at its edge
    return best && Object.assign(best, { q });
  }
  // Inside the transform box all of its keyframes can be dragged along. The one nearest to the mouse leads; a plain click there still means the empty graph, and Shift draws a new selection.
  function inBox(x, y) {
    const q = !outside(x, y) && x >= AXIS && frame(); if (!q || x < q.x0 - q.ox || x > q.x1 + q.ox || y < q.y0 - q.oy || y > q.y1 + q.oy) return null;
    let best = null, d = Infinity; const free = [...selection().keys()].some(c => c.kind === 'n'); // one that can go up and down, if there is any
    selection().forEach((ks, c) => { if (free && c.kind !== 'n') return; const w = C.view(c, c.prop.keys), sc = scaleOf(c); ks.forEach(k => { const r = Math.hypot(X(w.keys[k].t) - x, sc.y(w.val(k)) - y); if (r < d) { d = r; best = { curve: c, k }; } }); });
    return best;
  }
  function hitPivot(x, y) { // around a keyframe the ring of the anchor can still be grabbed, just outside the keyframe itself
    const q = !outside(x, y) && frame(); if (!q) return null;
    const r = Math.hypot(q.px - x, q.py - y), k = hitKey(x, y), o = hitGrip(x, y), held = warm ? 2 : 0, room = !o || r <= o.far + held ? 11 : 0; return room && r < room + held && !(k && k.d < 5.5 - held / 2) ? q : null; // next to a point of the box: the nearest of the two
  }
  let holding = ''; // the selection the anchor was placed for; any other selection starts with the anchor in the middle again
  const sharp = v => Math.floor(v) + .5; // the middle of the pixel a line falls on: crisp, and never more than half a pixel off the keyframe
  let ctrl = false; // Ctrl is held: the arrows on the sides show the way a stagger goes
  const holdCtrl = on => { if (ctrl !== on) { ctrl = on; dirty = true; } };
  window.addEventListener('mousemove', e => holdCtrl(e.ctrlKey), true); ['keydown', 'keyup'].forEach(n => window.addEventListener(n, e => holdCtrl(e.ctrlKey), true)); window.addEventListener('blur', () => holdCtrl(false));
  // A line of the box, open around every keyframe it passes over: the square of a keyframe takes up part of that. Bits too short to be seen as a line are left out.
  const OPEN = 10; // how far the box line stays away from the middle of a keyframe
  const dotsNow = () => { const l = []; shown.forEach(c => { const keys = keysOf(c), w = C.view(c, keys), s = scaleOf(c); keys.forEach((key, k) => l.push([X(key.t), s.y(w.val(k))])); }); return l; };
  function openLine([ax, ay], [bx, by], dots) {
    const len = Math.hypot(bx - ax, by - ay); if (!len) return []; const ux = (bx - ax) / len, uy = (by - ay) / len, out = []; let from = 0;
    const put = to => { if (to - from > 4) { const l = [ax + ux * from, ay + uy * from, ax + ux * to, ay + uy * to]; g.moveTo(l[0], l[1]); g.lineTo(l[2], l[3]); out.push(l); } };
    dots.filter(([x, y]) => Math.abs((x - ax) * uy - (y - ay) * ux) < 3.5).map(([x, y]) => (x - ax) * ux + (y - ay) * uy).filter(d => d > -OPEN && d < len + OPEN).sort((a, b) => a - b).forEach(d => { put(d - OPEN); from = Math.max(from, d + OPEN); }); put(len); return out;
  }
  function paintBox(corners, dots) {
    g.beginPath(); corners.forEach(([x, y], n) => n ? g.lineTo(x, y) : g.moveTo(x, y)); g.closePath(); g.fillStyle = g.strokeStyle = '#fff'; g.globalAlpha = .035; g.fill();
    g.beginPath(); const l = [].concat(...corners.map((a, n) => openLine(a, corners[(n + 1) % 4], dots))); g.globalAlpha = .55; g.lineWidth = .5; g.stroke(); g.globalAlpha = g.lineWidth = 1; if (opt.instant) cv.dataset.edges = JSON.stringify([corners, l, dots]); // read by the tests
  }
  /* The points of the box: short lines just outside its corners, going on where its sides end. The middle of a side shows nothing, only two arrows for the way it can stagger, while Ctrl is held.
     turn: how far a point leans over along with its side. */
  // Where the short lines begin and end, counted from the corner. At a keyframe they begin further out by half its square, so the space seen beside it is the space seen beside an empty corner. That space is about a quarter less than the one the box line leaves: at the same size it looks bigger.
  const markAt = ([x, y], dots) => { const half = 3.75, from = (OPEN - half) * .73 + (dots.some(([a, b]) => Math.hypot(a - x, b - y) < 3.5) ? half : 0); return [from, from + 3.07]; };
  const waysOf = o => o.ways || [[o.sx, 0], [0, o.sy]].filter(([a, b]) => a || b).map(([a, b]) => { const c = Math.cos(o.turn || 0), s = Math.sin(o.turn || 0); return [a * c - b * s, a * s + b * c]; }), spotOf = o => o.at || [sharp(o.ex), sharp(o.ey)];
  const boxShown = q => q && !(drag && ((drag.type === 'key' && !drag.inside) || drag.type === 'handle'));
  // Where the grid has to stay free: from the box to just past each of its short lines
  function boxMarks() {
    const lean = drag && drag.stagger, q = lean ? null : frame(); if (!lean && !boxShown(q)) return [];
    const dots = dotsNow(); return [].concat(...(lean ? leanGrips(leanBox(drag)) : grips(q)).filter(o => o.sx && o.sy).map(o => waysOf(o).map(([a, b]) => { const [x, y] = spotOf(o), far = markAt([x, y], dots)[1] + 3; return [x - a * 3, y - b * 3, x + a * far, y + b * far]; })));
  }
  function arrows(l, both) {
    const seen = [], lines = [], dots = dotsNow(); g.strokeStyle = 'rgba(255,255,255,.9)'; g.lineWidth = 1.25; g.lineJoin = 'round';
    l.forEach(o => {
      const [x0, y0] = spotOf(o), corner = o.sx && o.sy, two = !corner && both && o.many; g.lineCap = two ? 'round' : 'butt'; g.beginPath();
      if (two) {
        const far = AWAY + .5, tip = (x, y, a, b) => { g.moveTo(x - a * 1.5 - b * 3, y - b * 1.5 + a * 3); g.lineTo(x + a * 1.5, y + b * 1.5); g.lineTo(x - a * 1.5 + b * 3, y - b * 1.5 - a * 3); };
        g.save(); g.translate(x0, y0); if (o.turn) g.rotate(o.turn); [1, -1].forEach(s => { const a = o.sy ? s : 0, b = o.sx ? s : 0; tip(o.sx * far + a * 5, o.sy * far + b * 5, a, b); }); g.restore();
      } else if (corner) waysOf(o).forEach(([a, b]) => { const MARK = markAt([x0, y0], dots), m = [x0 + a * MARK[0], y0 + b * MARK[0], x0 + a * MARK[1], y0 + b * MARK[1]]; g.moveTo(m[0], m[1]); g.lineTo(m[2], m[3]); lines.push(m); });
      g.stroke(); seen.push([o.sx, o.sy, two ? 2 : corner ? 1 : 0, +(o.turn || 0).toFixed(3)]);
    });
    g.lineCap = 'butt'; g.lineJoin = 'miter'; g.lineWidth = 1; if (opt.instant) { cv.dataset.tips = JSON.stringify(seen); cv.dataset.marks = JSON.stringify(lines); } // read by the tests
  }
  /* While staggering the box leans over: the side being pulled goes as far as the furthest layer, the other side stays. The layers go by their order and not by their height,
     so the leaning sides move apart until all selected keyframes are inside. */
  function leanBox(d) {
    const q = d.q, y0 = q.y0 - q.oy, y1 = q.y1 + q.oy, x0 = q.x0 - q.ox, x1 = q.x1 + q.ox, up = !d.sy, by = up ? d.lift || 0 : X((d.far || 0) * S.fd) - X(0);
    const push = up ? x => by * (d.sx > 0 ? x - x0 : x1 - x) / (x1 - x0) : y => by * (d.sy > 0 ? y - y0 : y1 - y) / (y1 - y0), lean = up ? (x, y) => [x, y + push(x)] : (x, y) => [x + push(y), y], at = [], spots = [];
    selection().forEach((ks, c) => { const keys = keysOf(c), w = C.view(c, keys), s = scaleOf(c); keys.forEach((key, k) => { if (!C.isPicked(keys, key, ks)) return; const x = X(key.t), y = s.y(w.val(k)); spots.push([x, y]); at.push(up ? y - push(x) : x - push(y)); }); });
    let lo = Math.min(...at), hi = Math.max(...at); const thin = Math.max(0, (LEAST - hi + lo) / 2); lo -= thin; hi += thin;
    const b = up ? { x0, x1, y0: lo, y1: hi } : { x0: lo, x1: hi, y0, y1 }, slope = by / (up ? x1 - x0 : y1 - y0) * ((up ? d.sx : d.sy) > 0 ? 1 : -1);
    return { up, lean, slope, spots, box: Object.assign({}, q, b, { ox: 0, oy: 0 }), corners: [[b.x0, b.y0], [b.x1, b.y0], [b.x1, b.y1], [b.x0, b.y1]].map(([x, y]) => lean(x, y)) };
  }
  // The points of the leaning box: those on the leaning sides lean along, and the lines at the corners follow the side they belong to
  function leanGrips({ up, lean, slope, box }) {
    const turn = Math.atan(slope) * (up ? 1 : -1), n = Math.hypot(1, slope);
    return grips(box).map(o => { const [ex, ey] = lean(o.ex, o.ey), corner = o.sx && o.sy; return Object.assign(o, { ex, ey, at: up ? [sharp(ex), ey] : [ex, sharp(ey)], turn: !corner && (up ? o.sy : o.sx) ? turn : 0, ways: corner ? up ? [[o.sx / n, o.sx * slope / n], [0, o.sy]] : [[o.sx, 0], [o.sy * slope / n, o.sy / n]] : null }); });
  }
  function drawLean() {
    const d = drag, b = leanBox(d), { up, corners, spots } = b, c = corners.map(([x, y]) => up ? [sharp(x), y] : [x, sharp(y)]); const dots = dotsNow(); paintBox(c, dots);
    // the leaning sides go on and on
    g.save(); g.beginPath(); g.rect(AXIS, RULER, W - AXIS, H - RULER); g.clip(); g.strokeStyle = '#fff'; g.globalAlpha = .4; g.beginPath();
    (up ? [[c[0], c[1]], [c[3], c[2]]] : [[c[0], c[3]], [c[1], c[2]]]).forEach(([a, b]) => { const dx = b[0] - a[0], dy = b[1] - a[1], long = Math.max(1, Math.hypot(dx, dy)), f = (W + H) / long, h = (markAt(a, dots)[1] + 3) / long, k = (markAt(b, dots)[1] + 3) / long; openLine([a[0] - dx * h, a[1] - dy * h], [a[0] - dx * f, a[1] - dy * f], dots); openLine([b[0] + dx * k, b[1] + dy * k], [b[0] + dx * f, b[1] + dy * f], dots); }); g.stroke(); g.restore();
    arrows(leanGrips(b), true);
    if (opt.instant) { cv.dataset.lean = JSON.stringify(c); cv.dataset.held = JSON.stringify(spots); } // read by the tests
  }
  function drawFrame(under) {
    if (!drag && !preview && !busy && !settling) { const now = [...selection()].map(([c, ks]) => c.id + ':' + ks).join('|'); if (now !== holding) { holding = now; pivot.x = pivot.y = .5; } }
    const q = frame(), on = !!q && spots(q).some(o => near(o.x, q.px, .75) && near(o.y, q.py, .75)), caught = drag && drag.type === 'pivot' && drag.caught, show = boxShown(q); if (opt.instant || window.telling) cv.dataset.frame = show ? JSON.stringify({ grips: grips(q).map(o => [o.ex, o.ey]), ring: [q.px, q.py], on, caught: !!caught }) : ''; // read by the tests
    if (!show) return;
    if (under) {
    const [x0, x1] = [q.x0 - q.ox, q.x1 + q.ox].map(sharp), [y0, y1] = [q.y0 - q.oy, q.y1 + q.oy].map(sharp);
    paintBox([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], dotsNow()); return;
    }
    arrows(grips(q), ctrl && !(drag && (drag.type !== 'grip' || drag.way === 'stretch'))); // above the curves
    g.beginPath(); g.arc(q.px, q.py, 3, 0, 7); [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([a, b]) => { g.moveTo(q.px + a * 3, q.py + b * 3); g.lineTo(q.px + a * 6, q.py + b * 6); });
    g.strokeStyle = '#111'; g.lineWidth = 3; g.stroke(); g.strokeStyle = '#ffd34d'; g.lineWidth = 1.2; g.stroke(); g.lineWidth = 1; // the dark edge keeps it readable on top of a white keyframe
    if (on) { g.beginPath(); g.arc(q.px, q.py, 2.6, 0, 7); g.fillStyle = '#ffd34d'; g.fill(); } // sitting exactly on a keyframe or on a point of the box
    if (caught) ring(q.px, q.py, drag.caughtAt);
  }
  function ring(x, y, since, strength = 1) { // closes in on a spot, wide enough to be seen around the pointer
    const f = opt.instant ? 1 : Math.min(1, (performance.now() - since) / 140), e = 1 - (1 - f) * (1 - f);
    g.beginPath(); g.arc(x, y, 26 - 13 * e, 0, 7); g.globalAlpha = (.3 + .7 * e) * strength; g.strokeStyle = '#111'; g.lineWidth = 2.5; g.stroke(); g.strokeStyle = '#ffd34d'; g.lineWidth = 1; g.stroke(); g.globalAlpha = 1; if (f < 1) dirty = true;
  }
  // Dragged keyframes that come to the same time as a keyframe of another parameter: a line through both and a ring around the other one. Nothing snaps.
  // After a fast drag past one, or on moving on, it fades quickly.
  let lastFlat = null, flatAt = 0;
  function levelNow() { // the height the magnet holds the grabbed keyframe at, if it really got there
    const d = drag; if (d && d.sx !== undefined && preview && !d.stagger && typeof d.level === 'number') return d.level; if (!d || d.type !== 'key' || !preview || d.level === null || d.level === undefined) return null; const { c, k: hooked } = d.hook || { c: d.h.curve, k: d.h.k }, keys = keysOf(c), t = c.prop.keys[hooked].t + (d.dT || 0), i = keys.findIndex(k => Math.abs(k.t - t) < 1e-4);
    return i >= 0 && Math.abs(scaleOf(c).y(C.view(c, keys).val(i)) - d.level) < .6 ? d.level : null;
  }
  let met = new Map(), metFrom = null; const FLASH = 350;
  function meets(sel) {
    const now = performance.now();
    if (drag && drag.type === 'key' && drag.go && preview) {
      const moved = [], whose = []; sel.forEach((ks, c) => { const keys = keysOf(c); keys.forEach(key => { if (C.isPicked(keys, key, ks)) { moved.push(key.t); whose.push(c.uid); } }); });
      const from = metFrom && metFrom.length === moved.length ? metFrom : moved; metFrom = moved;
      stays(drag.sel).forEach(([uid, at, c, k]) => {
        const id = c.id + ':' + k, on = moved.some((t, i) => whose[i] !== uid && Math.abs(t - at) < S.fd * .1), was = met.get(id); if (!on && !moved.some((t, i) => whose[i] !== uid && (t - at) * (from[i] - at) < 0)) { if (was) was.on = false; return; }
        const m = was && (was.on || now - was.at < FLASH) ? was : { c: c.id, k, since: now }; m.at = now; m.on = on; met.set(id, m);
      });
    } else { metFrom = null; met.forEach(m => { m.on = false; }); }
    const lines = new Map(), rings = [];
    met.forEach((m, id) => {
      const c = shown.find(x => x.id === m.c), left = m.on ? 1 : opt.instant ? 0 : 1 - (now - m.at) / FLASH; if (left <= 0 || !c || !c.prop.keys[m.k]) return met.delete(id);
      const x = X(c.prop.keys[m.k].t); lines.set(x, Math.max(left, lines.get(x) || 0)); rings.push([x, scaleOf(c).y(C.view(c, c.prop.keys).val(m.k)), m.since, .5 * left]); if (!m.on) dirty = true;
    });
    const flat = levelNow(); if (flat !== lastFlat) { lastFlat = flat; flatAt = now; }
    if (flat !== null) { const y = Math.round(flat) + .5; g.globalAlpha = .35; g.strokeStyle = '#ffd34d'; g.lineWidth = 1; g.beginPath(); g.moveTo(AXIS, y); g.lineTo(W, y); g.stroke(); g.globalAlpha = 1; if (drag.type === 'key') levels(drag).forEach(([c, i, y2]) => { if (Math.abs(y2 - flat) < .6) rings.push([X(c.prop.keys[i].t), y2, flatAt, .5]); }); }
    if (opt.instant) cv.dataset.flat = flat === null ? '' : flat;
    lines.forEach((left, x) => { x = Math.round(x) + .5; g.globalAlpha = .22 * left; g.strokeStyle = '#ffd34d'; g.lineWidth = 1; g.beginPath(); g.moveTo(x, RULER); g.lineTo(x, H); g.stroke(); g.globalAlpha = 1; });
    rings.forEach(r => ring(...r)); if (opt.instant) cv.dataset.met = JSON.stringify(rings.map(r => r.slice(0, 2))); // read by the tests
  }
  function spots(q) { // where the anchor catches: on keyframes and on the eight points of the box
    const out = []; shown.forEach(c => { const w = C.view(c, keysOf(c)), s = scaleOf(c); w.keys.forEach((key, k) => out.push({ x: X(key.t), y: s.y(w.val(k)) })); });
    // A very thin box is drawn a little outside the keyframes; the anchor lands level with the keyframes, whether it comes near that spot or near the point
    grips(q).forEach(o => out.push({ x: o.ex + (o.sx < 0 ? q.ox : o.sx ? -q.ox : 0), y: o.ey + (o.sy < 0 ? q.oy : o.sy ? -q.oy : 0), dot: o })); return out;
  }
  function dragPivot(d, p) { // catches on the nearest spot; free everywhere else, also along the sides
    const q = d.q, x = p.x - d.dx, y = p.y - d.dy, on = (v, a, b) => b - a < 1 ? .5 : (v - a) / (b - a), away = o => Math.hypot(o.x - x, o.y - y); let best = { x, y }, far = 11;
    spots(q).forEach(o => { const r = o.dot ? Math.min(away(o), away(o.dot)) : away(o); if (r < far) { far = r; best = o; } });
    const now = far < 11 ? best.x.toFixed(1) + ' ' + best.y.toFixed(1) : ''; if (now !== d.caught) { d.caught = now; d.caughtAt = performance.now(); }
    pivot.x = on(best.x, q.x0, q.x1); pivot.y = on(best.y, q.y0, q.y1);
  }
  function dragStagger(d, dx) { // the side being pulled goes furthest, the other one stays
    const o = groups(d.sel), each = wayOf((T(dx) - T(0)) / (o.n - 1)) / S.fd, far = each * (o.n - 1); d.far = far; d.flipX = d.flipY = false;
    preview = each ? C.stagger(d.sel, c => d.sy > 0 ? o.of(c) : o.n - 1 - o.of(c), each * S.fd) : null; d.at = { x: d.x + X(far * S.fd) - X(0), y: NaN }; d.catch = (o.n - 1) * S.fd;
    const by = X(far * S.fd) - X(0); d.now = { x: [d.q.x0 + Math.min(0, by), d.q.x1 + Math.max(0, by)], y: [d.q.y0, d.q.y1].sort((a, b) => a - b) }; // from the leftmost to the rightmost place a keyframe can be at
    const f = n => (n < 0 ? '\u2212' : '+') + +Math.abs(n).toFixed(2) + (Math.abs(n) === 1 ? ' frame' : ' frames'); d.tip = [['Stagger', f(each), 'per ' + o.what], [d.sy > 0 ? 'Bottom one' : 'Top one', f(far), '']];
  }
  // The same up and down, from the point in the middle of the left or right side: in value instead of time. Left pulls the top layer furthest, right the bottom one.
  function dragStaggerUp(d, dy) {
    const sel = movable(d.sel), o = groups(sel), last = c => (d.sx > 0 ? o.of(c) : o.n - 1 - o.of(c)) === o.n - 1, per = scaleOf([...sel.keys()].find(last)).per, grain = Math.min(1, Math.pow(10, Math.floor(Math.log10(Math.abs(per) || 1)))); // clean numbers, as fine as the zoom allows
    const each = +(Math.round(dy * per / (o.n - 1) / grain) * grain).toFixed(6), far = each * (o.n - 1), r = each ? C.staggerValues(sel, c => d.sx > 0 ? o.of(c) : o.n - 1 - o.of(c), each) : null;
    preview = r && r.keys; d.lift = far / per; d.flipX = d.flipY = false; d.at = { x: NaN, y: d.y + d.lift }; d.loose = o.n;
    d.now = { x: [d.q.x0, d.q.x1].sort((a, b) => a - b), y: [d.q.y0 + Math.min(0, d.lift), d.q.y1 + Math.max(0, d.lift)] };
    const units = [...new Set([...sel.keys()].map(unitIn))], f = n => (n < 0 ? '\u2212' : '+') + num(Math.abs(n), 2) + (units.length === 1 ? units[0] : ''); d.tip = [['Stagger', f(each), 'per ' + o.what], [d.sx > 0 ? 'Bottom one' : 'Top one', f(far), '']]; if (r && r.clipped) d.tip.push(['Stopped at', 'the limit']);
  }
  function dragGrip(d, p, e) {
    p = hold(d, p); const { q, sx, sy } = d, dx = p.x - d.x, dy = p.y - d.y; if (!d.go && Math.hypot(dx, dy) < (e.ctrlKey || d.flat ? 6 : 3)) return; d.go = true;
    // Ctrl on the point in the middle of the top or bottom: sideways staggers in time, up and down stretches around the anchor. In the middle of the left or right it is the other way around: up and down staggers in value. The first bit of the way decides.
    if (!e.ctrlKey && !d.flat) d.way = ''; else if (!d.way) d.way = d.flat || (!sx && q.many && Math.abs(dx) > Math.abs(dy)) || (!sy && q.rows && Math.abs(dy) > Math.abs(dx)) ? 'stagger' : 'stretch';
    d.stagger = d.way === 'stagger'; if (d.stagger) return sy ? dragStagger(d, dx) : dragStaggerUp(d, dy);
    // The still point: the opposite side, or the anchor with Ctrl. An anchor on the very side being pulled cannot hold anything, so the opposite side does.
    const still = (side, a, b, mid) => e.ctrlKey && !near(mid, side < 0 ? a : b, 1) ? mid : side < 0 ? b : a;
    const ax = still(sx, q.x0, q.x1, q.px), ay = still(sy, q.y0, q.y1, q.py), ex = (sx < 0 ? q.x0 : q.x1) - ax, ey = (sy < 0 ? q.y0 : q.y1) - ay;
    let fx = sx ? 1 + dx / ex : 1, fy = sy ? 1 + dy / ey : 1;
    if (e.shiftKey && sx && sy) fx = fy = 1 + (dx * ex + dy * ey) / (ex * ex + ey * ey);
    const snap = (f, len) => near(f, -1, Math.min(14 / Math.abs(len), .35)) ? -1 : f; // catches at the exact mirror image
    if (sx) { fx = snap(fx, ex); if (Math.abs(fx) < Math.min(12 / Math.abs(ex), .25)) fx = 0; } // and where the two sides meet: everything on one frame
    d.level = null; if (sy) { fy = snap(fy, ey); if (opt.snap && Math.abs(fy) < Math.min(14 / Math.abs(ey), .25)) { fy = 0; if (!opt.stacked) d.level = ay; } } // with the magnet, squeezed flat: all on one value
    const r = C.scaleKeys(d.sel, fx, fy, T(ax), opt.stacked ? c => { // stacked: every curve is stretched inside its own strip
        const w = C.view(c, c.prop.keys), l = d.sel.get(c).map(k => w.val(k)), lo = Math.min(...l), hi = Math.max(...l); return hi + (lo - hi) * (q.y1 - q.y0 > 1 ? (ay - q.y0) / (q.y1 - q.y0) : 0); } : c => scaleOf(c).v(ay), step(), S.start, sx); d.flipX = fx < 0; d.flipY = r.sy < 0;
    preview = r.sx === 1 && r.sy === 1 ? null : r.keys; d.at = { x: sx ? ax + ex * r.sx : NaN, y: sy ? ay + ey * r.sy : NaN }; d.now = { x: [q.x0, q.x1].map(x => ax + (x - ax) * r.sx).sort((a, b) => a - b), y: [q.y0, q.y1].map(y => ay + (y - ay) * r.sy).sort((a, b) => a - b) }; // where the side being pulled is now
    const row = (name, f) => [name, plain(Math.round(f * 100)) + '\u202f%', f === -1 ? 'flipped' : ''];
    d.tip = []; if (sx) d.tip.push(row('Width', near(fx, -1, 1e-9) && near(r.sx, -1, .02) ? -1 : r.sx)); if (sy) d.tip.push(row('Height', r.sy)); if (r.clipped) d.tip.push(['Stopped at', 'the limit']); if (r.merged) d.tip.push(['Merges away', String(r.merged)]);
  }
  // The in and out points: small flags at the outer edge of both rulers. Dragging one moves it in After Effects too, on letting go, as one undo step.
  const workNow = () => drag && drag.type === 'work' ? drag.now : S.work;
  let edge = -1; // the flag under the mouse
  function hitWork(x, y) {
    if (!S || !S.comp || x < AXIS - 4 || x > W + 4 || !(y >= 0 && y <= 10 || y >= H + BASE - 10 && y <= H + BASE)) return -1;
    const far = S.work.map((t, i) => { const at = X(t); return at < AXIS - 1 || at > W + 1 ? Infinity : Math.abs(at + (i ? -3.5 : 3.5) - x); }), i = far[1] < far[0] ? 1 : 0; return far[i] <= 7 ? i : -1;
  }
  function dragWork(d, x) {
    const t = Math.round((T(C.clamp(x, AXIS, W)) + d.off + S.start) / S.fd) * S.fd - S.start, [a, b] = S.work; if (!d.go && Math.abs(x - d.x) < 3) return; d.go = true;
    d.now = d.side ? [a, C.clamp(t, a + S.fd, S.dur)] : [C.clamp(t, 0, b - S.fd), b]; const n = t2 => Math.round((t2 + S.start) / S.fd), len = Math.round((d.now[1] - d.now[0]) / S.fd);
    d.tip = [[d.side ? 'Out' : 'In', String(n(d.now[d.side]))], ['Length', len + frames(len)]];
  }
  async function setWork([a, b]) {
    if (busy || settling) return; busy = true; Boot.say(''); S.work = [a, b]; dirty = true; if (inOut()) goHome();
    try { await Host.call('setWork', { comp: S.comp, a, b }); } catch (e) { Boot.say(e.message, true); }
    busy = false; await read(wanted ? wanted.list : ids());
  }
  const gripCursor = o => !o.sy ? 'ew-resize' : !o.sx ? 'ns-resize' : o.sx === o.sy ? 'nwse-resize' : 'nesw-resize';
  cv.addEventListener('mouseleave', () => { over = false; if (retiming) dirty = true; if (!drag) { cv.style.cursor = ''; hot = ''; warm = false; light(''); if (ghostLine !== null) { ghostLine = null; dirty = true; } } });
  function boxCursor(p, ctrl) { warm = !ctrl && !!hitPivot(p.x, p.y); if (warm) { hot = ''; return 'pointer'; } const hk = hitKey(p.x, p.y), hh = hitHandle(p.x, p.y), o = hitGrip(p.x, p.y), yes = first(o, hk, hh); hot = yes ? o.sx + ',' + o.sy : ''; light(!yes && hh && !(hk && hk.d <= hh.d) ? hh.hit.side : ''); if (!yes && (hk || hh)) return ''; return !o ? '' : o.flat || (ctrl && (!o.sx && o.q.many || !o.sy && o.q.rows)) ? o.sy ? 'ew-resize' : 'ns-resize' : gripCursor(o); }
  cv.addEventListener('mousemove', e => { over = true; if (drag) return; if (space) { mouse = at(e); return; } const p = mouse = at(e), i = hitWork(p.x, p.y); if (i !== edge) { edge = i; dirty = true; } if (i >= 0) { hot = ''; warm = false; } if (retiming && i < 0 && S && S.comp) { if (overRetime(p, e.ctrlKey)) { hot = ''; warm = false; light(''); if (cv.style.cursor) cv.style.cursor = ''; return; } } cv.style.cursor = i >= 0 ? 'ew-resize' : boxCursor(p, e.ctrlKey) || (e.ctrlKey && !e.shiftKey && !e.altKey && S && S.comp && !hitKey(p.x, p.y) && !hitHandle(p.x, p.y) && hitCurve(p.x, p.y) ? 'copy' : ''); });
  function addPoint(hit) {
    const t = Math.round((hit.t + S.start) / S.fd) * S.fd - S.start, r = C.insertKey(hit.curve, t);
    if (!r) return Boot.say('There is already a keyframe on that frame.');
    picked = new Map([[hit.curve.id, [t]]]); byList = false; write(r, 'Add keyframe', picked);
  }
  const has = h => (picked.get(h.curve.id) || []).some(t => Math.abs(t - h.curve.prop.keys[h.k].t) < 5e-4);
  function pick(h, add) {
    const t = h.curve.prop.keys[h.k].t, on = has(h);
    if (!add) picked = new Map();
    const list = (picked.get(h.curve.id) || []).filter(x => Math.abs(x - t) >= 5e-4);
    if (!(add && on)) list.push(t);
    picked.set(h.curve.id, list); byList = false;
  }

  // ---------- the hand ----------
  /* As in After Effects: while the space bar is held the mouse is a hand that moves the graph, wherever it is pressed. A short tap plays and stops,
     so that waits for the key to come up again. The hand itself shows a moment later, or it would blink at every tap. */
  let space = null, grab = false; const TAP = 300;
  const hand = () => { document.body.classList.toggle('hand', grab || !!(space && (space.used || performance.now() - space.at > 110))); document.body.classList.toggle('grab', grab); };
  function holdSpace() { space = { at: performance.now(), used: false }; hot = ''; warm = false; light(''); ghostLine = null; dirty = true; setTimeout(hand, 120); }
  function dropSpace(play) { const s = space; space = null; hand(); if (!s || !play || s.used || performance.now() - s.at > TAP || drag || !S || !S.comp) return;
    Host.call('play').then(r => Boot.note('PLAY command ' + r.id + (r.named ? ' by name' : '') + ', keyboard here: ' + document.hasFocus()), x => Boot.say(x.message, true)); }
  window.addEventListener('mouseup', () => { if (grab) { grab = false; hand(); } }, true);

  // ---------- mouse ----------
  const at = e => { const r = cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  cv.addEventListener('contextmenu', e => e.preventDefault());
  cv.addEventListener('wheel', e => { e.preventDefault(); if (!S || !S.comp || drag) return; const p = at(e), f = Math.pow(1.0015, C.clamp(e.deltaY, -300, 300)); zoom(p.x, p.y, f, f); }, { passive: false });
  cv.addEventListener('mousedown', e => {
    if (!S || !S.comp || busy || settling || drag) return;
    e.preventDefault(); cv.focus(); closePop(); if (busy) return; mouse = at(e); const { x, y } = mouse; // leaving a box may just have written its value
    if ((e.button === 2 && e.altKey) || (e.button === 0 && held[2])) { drag = { type: 'zoom', x, y, lx: x, ly: y }; return; }
    if (e.button === 0 && space) { space.used = grab = true; hand(); drag = { type: 'pan', lx: x, ly: y }; return; }
    if (e.button === 1 || (e.button === 0 && held[1])) { drag = { type: 'pan', lx: x, ly: y }; return; }
    if (e.button !== 0) return;
    const flag = hitWork(x, y); if (flag >= 0) { drag = { type: 'work', side: flag, x, off: S.work[flag] - T(x), now: S.work.slice() }; return refresh(); }
    if (y < RULER || y > H) { drag = { type: 'time' }; scrub(x); return; }
    if (retiming && pressRetime(x, y, e)) return;
    let hk = hitKey(x, y), hh = hitHandle(x, y); const piv = !e.ctrlKey && hitPivot(x, y), // Ctrl+click on the curve adds a keyframe, also under the anchor
      near8 = hitGrip(x, y), grip = first(near8, hk, hh) && near8; if (grip) hk = hh = null;
    if (piv) { document.body.classList.add('anchor'); drag = { type: 'pivot', q: piv, dx: x - piv.px, dy: y - piv.py };
    } else if (grip) { const q = grip.q; drag = { type: 'grip', q, flat: grip.flat, sx: grip.sx, sy: grip.sy, x, y, px: x, py: y, ta: T(x), va: level(y), box: { t: [q.x0, q.x1, q.px].map(T), v: [q.y0, q.y1, q.py].map(level) } };
    } else if (hh && (!hk || hh.d < hk.d)) {
      const h = hh.hit, w = C.view(h.curve, h.curve.prop.keys);
      drag = { type: 'handle', h, x, y, px: x, py: y, ta: T(x), va: level(y), w, i: w.ease(h.k, h.side).i, dt: w.seg(h.k, h.side).dt };
    } else if (hk) {
      const add = e.shiftKey, held = (add ? has(hk.hit) : e.ctrlKey && !e.altKey) ? { picked: new Map([...picked].map(([id, ts]) => [id, ts.slice()])) } : null; if (!has(hk.hit) || (!add && !held && picked === byLayer)) pick(hk.hit, add); // Shift on a selected one: a click lets go of it, a drag takes it along
      drag = has(hk.hit) ? { type: 'key', h: hk.hit, x, y, px: x, py: y, ta: T(x), va: level(y), was: add, held } : null;
    } else if (e.ctrlKey && !e.shiftKey && !e.altKey && hitCurve(x, y)) { return addPoint(hitCurve(x, y));
    } else { const h = inBox(x, y); drag = h && !e.shiftKey ? { type: 'key', inside: true, h, x, y, px: x, py: y, ta: T(x), va: level(y) } : { type: 'box', x, y, add: e.shiftKey, anew: !!h }; }
    if (drag && drag.type !== 'box' && !drag.inside) fresh = false;
    if (drag && (drag.type === 'key' || drag.type === 'handle' || drag.type === 'grip')) { drag.sel = selection(); frozen = new Map(shown.map(c => [c.id, rangeNow(c)])); }
    refresh();
  });
  function scrub(x) {
    let t = Math.round((T(x) + S.start) / S.fd) * S.fd - S.start, d = 7;
    shown.forEach(c => c.prop.keys.forEach(k => { const q = Math.abs(X(k.t) - x); if (q < d) { d = q; t = k.t; } }));
    sendTime(C.clamp(t, 0, S.dur - S.fd));
  }
  // The grabbed spot is remembered as a time and a value, so the keyframe stays under the mouse while the view moves
  const level = y => V.v0 + (H - y) / (H - RULER) * (V.v1 - V.v0);
  function hold(d, p) {
    d.x = X(d.ta); d.y = H - (d.va - V.v0) / (V.v1 - V.v0) * (H - RULER); if (d.h) d.sc = scaleOf(d.h.curve);
    if (d.type === 'grip') { const x = d.box.t.map(X), y = d.box.v.map(v => H - (v - V.v0) / (V.v1 - V.v0) * (H - RULER)); d.q = Object.assign({}, d.q, { x0: x[0], x1: x[1], px: x[2], y0: y[0], y1: y[1], py: y[2] }); }
    const rim = d.type === 'key' && rimOf(d), wait = (by, r, lo, hi) => C.clamp(by, Math.min(0, lo + PAD - r[0]), Math.max(0, hi - PAD - r[1]));
    if (rim) return { x: d.px + wait(p.x - d.px, rim.x, AXIS, W), y: opt.stacked ? C.clamp(p.y, Math.min(d.py, RULER + 14), Math.max(d.py, H - 14)) : d.py + wait(p.y - d.py, rim.y, RULER, H) };
    return { x: C.clamp(p.x, Math.min(d.px, AXIS + 14), Math.max(d.px, W - 14)), y: C.clamp(p.y, Math.min(d.py, RULER + 14), Math.max(d.py, H - 14)) }; // with the mouse outside, what is dragged waits at the edge, in sight
  }
  // Shift: only sideways, or only up and down. The first bit of the way decides, and that stays until Shift is let go, also back at the start.
  function straight(d, dx, dy, on) {
    if (!on) { d.axis = ''; d.sure = false; return [dx, dy]; }
    if (!d.sure) d.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y'; if (Math.hypot(dx, dy) >= 12) d.sure = true;
    return d.axis === 'x' ? [dx, 0] : [0, dy];
  }
  function dragHandle(d, p, e) {
    p = hold(d, p); const c = d.h.curve, key = d.w.keys[d.h.k], o = d.w.offset(d.h.k, d.h.side), at = d.w.val(d.h.k);
    d.vx = X(key.t + o.t) - X(key.t); d.vy = d.sc.y(at + o.v) - d.sc.y(at); d.go = true;
    // Together with Ctrl or Alt, Shift moves one side only, which breaks the handle
    const alone = e.shiftKey && (e.ctrlKey || e.altKey), [dx, dy] = straight(d, p.x - d.x, p.y - d.y, e.shiftKey && !alone), q = d.h.side === 'o' ? 1 : -1, len = d.vx * d.vx + d.vy * d.vy;
    const mode = e.ctrlKey ? 'length' : e.altKey ? 'angle' : 'free';
    const dInf = mode === 'length' ? d.i * (((d.vx + dx) * d.vx + (d.vy + dy) * d.vy) / len - 1) : q * (T(dx) - T(0)) / d.dt * 100;
    preview = C.dragHandles(d.sel, d.h, dInf, dy * d.sc.per, mode, alone, !evenly()); d.tip = handleTip(d);
  }
  // The shown keyframes that stay where they are during a drag, as [parameter, time, curve, number]
  function stays(sel) {
    const going = new Map(), out = []; sel.forEach((ks, c) => going.set(c.uid, new Set([...(going.get(c.uid) || []), ...ks])));
    shown.forEach(c => { const g = going.get(c.uid); c.prop.keys.forEach((k, i) => { if (!g || !g.has(i)) out.push([c.uid, k.t, c, i]); }); });
    return out;
  }
  /* Snap: close to the height of another keyframe, a dragged one lands exactly on it. Up and down only; the time stays free. The grabbed keyframe goes first, but any other
     selected one can catch as well, and the heights where the dragged ones started count too, so a curve can snap to itself. */
  const NEAR = 10, heightOf = (c, i) => scaleOf(c).y(C.view(c, c.prop.keys).val(i));
  const levels = d => { const still = new Set(stays(d.sel).map(([, , c, i]) => c.id + ':' + i)), out = []; shown.forEach(c => { if (c.kind !== 'n' || (opt.stacked && !d.sel.has(c))) return; const w = C.view(c, c.prop.keys), s = scaleOf(c); c.prop.keys.forEach((_, i) => { if (still.has(c.id + ':' + i) || d.sel.has(c)) out.push([c, i, s.y(w.val(i)), !still.has(c.id + ':' + i)]); }); }); return out; };
  function snapped(d, dy) {
    const all = levels(d), home = d.h.curve, per = scaleOf(home).per; let best = null, hook = null, at = null;
    const look = (c, k, first) => { // how far the grabbed one has to go so that this one lands on a level
      const from = heightOf(c, k), rate = per / scaleOf(c).per; // in Relative the same step in value is a different way on each curve
      all.forEach(([o, i, y, moving]) => {
        if ((o === c && i === k) || (opt.stacked && o !== c) || ((moving || !first) && Math.abs(y - from) < 1)) return; // where it started itself is no catch
        const by = (y - from) / rate; if (Math.abs(y - from - dy * rate) <= NEAR && (best === null || Math.abs(by - dy) < Math.abs(best - dy))) { best = by; hook = { c, k }; at = y; }
      });
    };
    look(home, d.h.k, true);
    if (best === null && !evenly()) { let n = 0; d.sel.forEach((ks, c) => { if (c.kind === 'n') ks.forEach(k => { if (n++ < 300 && !(c === home && k === d.h.k)) look(c, k, false); }); }); }
    d.level = at; d.hook = hook; return best === null ? dy : best;
  }
  function dragKey(d, p, e) {
    p = hold(d, p);
    let dx = p.x - d.x, dy = p.y - d.y; if (!d.go && Math.hypot(dx, dy) < 4) return false; d.go = true;
    [dx, dy] = straight(d, dx, dy, e.shiftKey);
    if (d.h.curve.kind === 's' && !e.altKey && Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx) && !d.told) {
      d.told = true; $('separate').classList.add('hint');
      Boot.say(d.h.curve.prop.lead ? 'Joined Position only moves sideways here. Click "Separate X and Y" on the right to move it up and down.' : 'This property follows a path, so its keyframes only move sideways here.', true);
      if (!opt.side) $('side').click();
    }
    d.level = null; if (opt.snap && dy && !e.altKey && d.h.curve.kind === 'n') dy = snapped(d, dy);
    const t = d.h.curve.prop.keys[d.h.k].t, dT = dx ? onGrid(t + T(dx) - T(0)) - t : 0;
    d.label = e.altKey ? 'Split keyframes' : e.ctrlKey ? 'Duplicate keyframes' : 'Move keyframes';
    if (e.altKey) {
      if ([...d.sel.keys()].every(c => c.kind !== 'n')) Boot.say(d.h.curve.kind === 't' ? 'These keyframes cannot be split.' : 'Separate X and Y first to split a Position keyframe.');
      preview = C.splitKeys(d.sel, wayOf(T(dx) - T(0)), step());
    } else preview = (e.ctrlKey ? C.duplicateKeys : C.dragKeys)(d.sel, d.h.curve, Math.abs(dT) < 1e-6 ? 0 : dT, dy * d.sc.per, !evenly());
    d.dT = e.altKey ? wayOf(T(dx) - T(0)) : Math.abs(dT) < 1e-6 ? 0 : dT;
    const canSplit = [...d.sel.keys()].some(c => c.kind === 'n');
    d.tip = e.altKey ? canSplit && keyTip(d, wayOf(T(dx) - T(0)), true) : keyTip(d, Math.abs(dT) < 1e-6 ? 0 : dT);
    return true;
  }
  const redrag = d => (d.type === 'key' ? dragKey : d.type === 'grip' ? dragGrip : dragHandle)(d, mouse, d.mods);
  /* Dragging a keyframe, a handle or a side of the transform box past an edge takes the view along. The further out the mouse, the faster; it speeds up and slows down gently.
     The side being left behind moves slower at first, which zooms out a little. */
  const ZONE = 30, RAMP = 80;
  /* Changing a number does the same: the view opens up just enough to keep what is being changed in the picture, and closes again on the way back.
     Only for what was in the picture to begin with. */
  function changing(d, keysFor) { // where the changed keyframes are, or the ends of their handles: time and height in the picture
    const side = /^left/.test(d.field) ? 'i' : /^right/.test(d.field) ? 'o' : '', list = new Map();
    d.sel.forEach((ks, c) => { const keys = keysFor(c), y = scaleOf(c), w = C.view(c, keys); keys.forEach((key, k) => {
      if (!C.isPicked(keys, key, ks) || (side && !w.has(k, side))) return; const o = side ? w.offset(k, side) : { t: 0, v: 0 };
      list.set(c.id + '|' + key.o, { t: key.t + o.t, v: V.v0 + (H - y.y(w.val(k) + o.v)) / (H - RULER) * (V.v1 - V.v0) });
    }); });
    return list;
  }
  function followField(d, dt) {
    if (!d.sel || (!preview && !d.from)) return;
    if (!d.from) { const v = V; d.from = { view: v, at: new Map([...changing(d, c => c.prop.keys)].filter(([, q]) => q.t >= v.t0 && q.t <= v.t1 && q.v >= v.v0 && q.v <= v.v1)) }; }
    const v = d.from.view, to = Object.assign({}, v), mt = (v.t1 - v.t0) * .08, mv = (v.v1 - v.v0) * .12;
    changing(d, c => preview && preview.get(c.uid) || c.prop.keys).forEach((q, id) => {
      const s = d.from.at.get(id); if (!s) return;
      to.t0 = Math.min(to.t0, q.t - Math.min(mt, s.t - v.t0)); to.t1 = Math.max(to.t1, q.t + Math.min(mt, v.t1 - s.t)); to.v0 = Math.min(to.v0, q.v - Math.min(mv, s.v - v.v0)); to.v1 = Math.max(to.v1, q.v + Math.min(mv, v.v1 - s.v));
    });
    const far = ['t0', 't1'].some(k => Math.abs(to[k] - V[k]) > (V.t1 - V.t0) * 5e-4) || ['v0', 'v1'].some(k => Math.abs(to[k] - V[k]) > (V.v1 - V.v0) * 5e-4); if (!far) return;
    d.home = v; const e = plainly() ? 1 : 1 - Math.exp(-dt / .08), n = {}; Object.keys(to).forEach(k => { n[k] = V[k] + (to[k] - V[k]) * e; }); V = n; dirty = true;
  }
  /* Staggering, and with Ctrl or Shift, the transform box also grows at sides the mouse is not at. Those that were in the picture stay in it: the view opens up for them.
     The side at the mouse is left to follow, which only moves when the mouse goes past the edge. */
  function spill(d, dt) {
    if (!d.now) return false; const v = d.begin = d.begin || V, M = 28, e = plainly() ? 1 : 1 - Math.exp(-dt / .035), n = Object.assign({}, V); let any = false;
    const one = (lo, hi, a, b, was, now, px, at, mouse, up) => { if (V[hi] - V[lo] > 6 * (v[hi] - v[lo])) return; // wide enough. up: the picture coordinate grows against the value
      const len = b - a, per = (V[hi] - V[lo]) / len, room = x => (x - v[lo]) / (v[hi] - v[lo]) * len, r = was.map(room).sort((x, y) => x - y), held = side => Math.abs(at - now[side]) < 1 && Math.abs(at - C.clamp(mouse, a + 14, b - 14)) < 24;
      [0, 1].forEach(side => {
        const free = up ? (side ? r[0] : len - r[1]) : side ? len - r[1] : r[0]; if (free < 0 || held(side) || Math.abs(now[side] - px[side]) < 1) return; // out of the picture from the start, in the hand, or not moving
        const out = side ? now[1] + Math.min(M, free) - b : a + Math.min(M, free) - now[0]; if (out < .5) return;
        any = true; if (up ? !side : side) n[hi] += out * per * e; else n[lo] -= out * per * e;
      });
    };
    one('t0', 't1', AXIS, W, d.box.t.slice(0, 2), d.now.x, [d.q.x0, d.q.x1].sort((x, y) => x - y), d.at.x, mouse.x, false);
    if (!opt.stacked) one('v0', 'v1', RULER, H, d.box.v.slice(0, 2), d.now.y, [d.q.y0, d.q.y1].sort((x, y) => x - y), d.at.y, mouse.y, true);
    if (any) { d.home = d.home || V; V = n; redrag(d); dirty = true; fieldsUI(); } return any;
  }
  /* Moving several keyframes together: the view follows all of them, wherever they are grabbed. When their box touches the edge it waits there, in sight, and the view
     travels along at the same zoom, so the box keeps its size. Only what was in the picture to begin with counts. */
  const minMax = l => [Math.min(...l), Math.max(...l)], outerOf = m => { const l = [...m.values()]; return { t: minMax(l.map(q => q.t)), v: minMax(l.map(q => q.v)) }; }, PAD = 15;
  const yAt = q => H - (q - V.v0) / (V.v1 - V.v0) * (H - RULER);
  function rimOf(d) { // where the sides of the group are on screen when the drag starts; null for a single keyframe
    if (d.rim !== undefined) return d.rim; const v = V; d.from = new Map([...changing(d, c => c.prop.keys)].filter(([, q]) => q.t >= v.t0 && q.t <= v.t1 && q.v >= v.v0 && q.v <= v.v1));
    if (d.from.size < 2) return d.rim = null; const was = outerOf(d.from); return d.rim = { x: was.t.map(X), y: [yAt(was.v[1]), yAt(was.v[0])] };
  }
  function endsOf(d) { // where the sides of the group are now, so that a group that has reached its limit does not move the view; not in a direction it is not going at all
    const now = outerOf(new Map([...changing(d, c => preview.get(c.uid) || c.prop.keys)].filter(([id]) => d.from.has(id)))), still = [Infinity, -Infinity], up = d.h.curve.kind === 'n' && d.axis !== 'x' && !d.mods.altKey;
    return { x: d.axis === 'y' ? still : now.t.map(X), y: up ? [yAt(now.v[1]), yAt(now.v[0])] : still };
  }
  function follow(dt) {
    const d = drag, flag = d && d.type === 'work' && d.go; if (d && (d.type === 'nudge' || d.type === 'field' && d.go)) return followField(d, dt); if (!flag && (!d || !['key', 'handle', 'grip'].includes(d.type) || !d.go || !preview || !d.mods)) return;
    if (d.type === 'grip') { spill(d, dt); if (!preview) return; } const group = d.type === 'key' && rimOf(d) ? endsOf(d) : null;
    const slack = (d.stagger ? d.catch : S.fd) / (V.t1 - V.t0) * (W - AXIS) / 2 + 12; let kx, ky;
    if (flag) kx = X(d.now[d.side]); else if (d.type === 'grip') { kx = d.at.x; ky = d.at.y; }
    else {
      const c = d.h.curve, key = c.prop.keys[d.h.k], to = c.kind === 'n' && !d.mods.altKey && d.type === 'key' && (preview.get(c.uid) || []).find(k => Math.abs(k.t - key.t - d.dT) < 1e-4 && (!k.dup || k.mark));
      kx = X(key.t + (d.dT || 0)); ky = d.sc.y(to ? to.v[c.dims[0]] : C.view(c, c.prop.keys).val(d.h.k));
      if (d.type === 'handle') { const w = C.view(c, preview.get(c.uid)), o = w.offset(d.h.k, d.h.side); kx = X(key.t + o.t); ky = d.sc.y(w.val(d.h.k) + o.v); }
    }
    // Nothing moves until the mouse goes further out than where it started, nor when the keyframe itself has stopped, for example at 100 %
    const speed = over => { const u = C.clamp(Math.abs(over) / RAMP, 0, 1); return Math.sign(over) * u * (.3 + .7 * u) * 1.1; }; // screens per second
    const shove = (by, rim, ends, lo, hi, slack) => { const over = Math.max(0, rim[1] + by - Math.max(hi - PAD, rim[1] + 8)), under = Math.min(0, rim[0] + by - Math.min(lo + PAD, rim[0] - 8)); return speed(over && ends[1] > hi - 40 - slack ? over : under && ends[0] < lo + 40 + slack ? under : 0); };
    const push = (at, start, key, lo, hi, slack) => {
      const far = Math.max(hi - ZONE, Math.min(start + 8, hi - 4)), near = Math.min(lo + ZONE, Math.max(start - 8, lo + 4));
      return speed(at > far && key > far - slack ? at - far : at < near && key < near + slack ? at - near : 0);
    };
    const ease = 1 - Math.exp(-dt / .13), v = d.vel = d.vel || { x: 0, y: 0 };
    v.x += ((group ? shove(mouse.x - d.px, d.rim.x, group.x, AXIS, W, slack) : push(mouse.x, flag ? d.x : d.px, kx, AXIS, W, slack)) - v.x) * ease; v.y += flag ? 0 : ((group && !opt.stacked ? shove(mouse.y - d.py, d.rim.y, group.y, RULER, H, 14) : push(mouse.y, d.py, ky, RULER, H, d.stagger && !d.sy ? 14 + d.loose / 2 : 14)) - v.y) * ease;
    if (Math.abs(v.x) < .002) v.x = 0; if (Math.abs(v.y) < .002) v.y = 0; if (!v.x && !v.y) return;
    const home = d.home = d.home || V, side = (a, b, a0, b0, speed) => { // speed > 0 moves towards b
      const span = b - a, full = b0 - a0, step = speed * dt * span, lag = group ? step : step * (1 - .5 * C.clamp((1.8 * full - span) / (.4 * full), 0, 1));
      return speed > 0 ? [a + lag, b + step] : [a + step, b + lag];
    };
    const t = side(V.t0, V.t1, home.t0, home.t1, v.x), l = side(V.v0, V.v1, home.v0, home.v1, -v.y);
    V = { t0: t[0], t1: t[1], v0: l[0], v1: l[1] }; if (flag) { dragWork(d, mouse.x); tipUI(); } else redrag(d); dirty = true; fieldsUI();
  }
  // After an edit the view travels quickly to where it belongs instead of jumping. In Relative the curves change scale as well, along the same way.
  const ranges = () => opt.relative ? new Map(shown.map(c => [c.id, range(c)])) : null;
  function reframe(was) { const move = opt.autozoom && !ownView; if (move || was) glideTo(() => { if (move) fitHome(); }, was); }
  function glideTo(set, was, ms) {
    const from = V; glide = null; set(); dirty = true; if (plainly()) return;
    glide = { from, to: V, at: performance.now(), now: from, ranges: was, q: 0, ms: ms || 220 }; V = from;
  }
  function gliding() {
    if (!glide) return; dirty = true; if (V !== glide.now) { glide = null; return; } // something else moved the view
    const f = C.clamp((performance.now() - glide.at) / glide.ms, 0, 1), q = glide.q = f * f * (3 - 2 * f), v = {};
    Object.keys(glide.to).forEach(k => { v[k] = glide.from[k] + (glide.to[k] - glide.from[k]) * q; });
    V = f < 1 ? v : glide.to; if (f < 1) glide.now = V; else glide = null;
    if (drag && drag.go && drag.mods) redrag(drag); // keeps up with the mouse
  }
  let movedAt = performance.now();
  function motion() { const n = performance.now(), dt = Math.min(.05, (n - movedAt) / 1000); movedAt = n; follow(dt); gliding(); showLive(); if (!drag) document.body.classList.remove('anchor'); }
  function fieldDrag(d, ctrl) { // Ctrl: whole numbers only, one by one, and curves going the other way change the other way
    const x = ctrl ? Math.round(d.total) : d.field === 'keyTime' ? timeStep(d.total) : Math.round(d.total * 100) / 100;
    preview = x ? C.setField(d.sel, d.field, { rel: true, x, mirror: ctrl, whole: ctrl }, S.fd, S.start) : null; d.tip = preview && fieldTip(d.sel, d.field, x); dirty = true; fieldsUI();
  }
  window.addEventListener('mousemove', e => {
    if (!drag || drag.type === 'nudge' || drag.type === 'list') return;
    if (drag.type === 'field') {
      const d = drag, step = e.clientX - d.x;
      if (!d.go && Math.abs(step) < 4) return;
      d.go = true; d.x = e.clientX; document.body.classList.add('scrub');
      // Added up move by move, so pressing Alt or Shift halfway never makes the number jump
      const time = /Time/.test(d.field); d.total += step * (time ? .2 : 1) * (e.altKey ? .1 : e.shiftKey ? 10 : 1);
      return fieldDrag(d, e.ctrlKey);
    }
    const p = at(e), last = mouse; mouse = p; const d = drag;
    if (d.type === 'pan') { const kx = (V.t1 - V.t0) / (W - AXIS) * (p.x - last.x), ky = (V.v1 - V.v0) / (H - RULER) * (p.y - last.y); V = { t0: V.t0 - kx, t1: V.t1 - kx, v0: V.v0 + ky, v1: V.v1 + ky }; ownView = true; }
    else if (d.type === 'zoom') zoom(d.x, d.y, Math.exp(-(p.x - last.x) / 150), Math.exp((p.y - last.y) / 150));
    else if (d.type === 'time') scrub(p.x);
    else if (d.type === 'work') dragWork(d, p.x);
    else if (d.type === 'handle') {
      d.mods = { ctrlKey: e.ctrlKey, altKey: e.altKey, shiftKey: e.shiftKey }; dragHandle(d, p, d.mods);
    } else if (d.type === 'key') {
      d.mods = { ctrlKey: e.ctrlKey, altKey: e.altKey, shiftKey: e.shiftKey }; if (!dragKey(d, p, d.mods)) return;
    }
    else if (d.type === 'retime') (d.slide ? slideLine : dragRetime)(d, p);
    else if (d.type === 'pivot') dragPivot(d, p);
    else if (d.type === 'grip') { d.mods = { ctrlKey: e.ctrlKey, shiftKey: e.shiftKey }; dragGrip(d, p, d.mods); }
    dirty = true; if (['key', 'handle', 'grip', 'retime'].includes(d.type)) fieldsUI();
  });
  window.addEventListener('mouseup', async () => {
    const d = drag; if (!d || d.type === 'nudge' || d.type === 'list') return; if (preview) haunt(); if (preview || ((d.type === 'work' || d.slide) && d.go)) { tipUI(); stay(); } drag = null; followed = !!d.home && !!preview;
    if (d.inside && !d.go) d.type = 'box'; // just a click
    if (d.home && !preview && !(d.type === 'work' && drag !== d && d.go && String(d.now) !== String(S.work))) reframe(); // a moved in or out point stays in sight
    if (d.type === 'retime') return endRetime(d);
    if (d.type === 'work') { refresh(); if (d.go && String(d.now) !== String(S.work)) setWork(d.now); return; }
    if (d.type === 'grip' && preview) { if (d.flipX) pivot.x = 1 - pivot.x; if (d.flipY) pivot.y = 1 - pivot.y; return write(preview, d.stagger ? 'Stagger keyframes' : d.flipX || d.flipY ? 'Flip keyframes' : 'Scale keyframes', timesAfter(preview)); }
    if (d.type === 'field') {
      document.body.classList.remove('scrub');
      if (!d.go) { frozen = null; d.el.focus(); return; }
      cv.focus(); if (preview) return write(preview, 'Set value', selectedAfter(d.el, preview));
      frozen = null; return refresh();
    }
    if (d.type === 'box') {
      const first = fresh; fresh = false; if (first && !d.add && count() && Math.abs(mouse.x - d.x) <= 3 && Math.abs(mouse.y - d.y) <= 3) { frozen = null; return refresh(); }
      if (d.anew && (Math.abs(mouse.x - d.x) > 3 || Math.abs(mouse.y - d.y) > 3)) d.add = false; // drawn from inside the transform box: a new selection. From outside Shift adds to it.
      const whole = byList || !count(); byList = false; if (!d.add) picked = new Map();
      const [x0, x1] = [d.x, mouse.x].sort((a, b) => a - b), [y0, y1] = [d.y, mouse.y].sort((a, b) => a - b);
      if (x1 - x0 > 3 || y1 - y0 > 3) {
        let any = false;
        shown.forEach(c => { const w = C.view(c, c.prop.keys), s = scaleOf(c), l = picked.get(c.id) || []; w.keys.forEach((k, i) => { const x = X(k.t), y = s.y(w.val(i)); if (x >= x0 && x <= x1 && y >= y0 && y <= y1) { any = true; if (!l.includes(k.t)) l.push(k.t); } }); picked.set(c.id, l); });
        // No keyframe inside, but over the line of a curve: that whole curve
        const lines = any ? [] : shown.filter(c => crosses(c, x0, x1, y0, y1)); lines.forEach(c => picked.set(c.id, allKeys(c.id))); byList = lines.length > 0 && (!d.add || whole);
      }
    }
    if (preview && (d.type === 'key' || d.type === 'handle')) return write(preview, d.type === 'key' ? d.label : 'Adjust handles', timesAfter(preview));
    // Ctrl+click adds a keyframe to the selection or takes it out; only a Ctrl+drag duplicates
    if (d.type === 'key' && !d.go && d.held) { picked = d.held.picked; pick(d.h, true); frozen = null; return refresh(); }
    // A plain click on one of several selected keyframes narrows the selection to it
    if (d.type === 'key' && !d.go && !d.was && count() > 1) { clicked = { picked, byList, at: performance.now() }; pick(d.h, false); }
    frozen = null; refresh();
  });
  cv.addEventListener('dblclick', e => {
    const p = at(e), h = hitKey(p.x, p.y); if (!busy && hitPivot(p.x, p.y)) { pivot.x = pivot.y = .5; dirty = true; return; } if (!h || p.y < RULER || busy) return;
    if (h.hit.curve.kind === 't') return Boot.say('This keyframe has no single number. Edit its value in After Effects.');
    if (h.hit.curve.kind === 's') return Boot.say('Separate X and Y first to type a Position value.');
    const c = h.hit.curve, key = c.prop.keys[h.hit.k], el = $('pop');
    // Typing a value reaches every keyframe you chose yourself, but never a whole curve picked from the list
    if (clicked && performance.now() - clicked.at < 700 && !clicked.byList) { picked = clicked.picked; refresh(); }
    if (!has(h.hit) || byList) { pick(h.hit, false); refresh(); }
    if (count() > 1) Boot.say('This changes all ' + count() + ' selected keyframes.');
    el.value = shownNum(C.view(c, c.prop.keys).val(h.hit.k)); el.dataset.was = el.value; el.hidden = false; popKey = { id: c.id, k: h.hit.k };
    el.style.left = C.clamp(X(key.t) + 8, AXIS, W - 96) + 'px'; el.style.top = C.clamp(scaleOf(c).y(C.view(c, c.prop.keys).val(h.hit.k)) - 32, RULER, H - 28) + 'px'; el.focus(); el.select();
  });
  function closePop() { $('pop').hidden = true; }
  // The box on the keyframe takes typing and arrow keys. It always shows the keyframe it belongs to.
  let popKey = null;
  const popText = () => { const c = popKey && curves.find(x => x.id === popKey.id), keys = c && keysOf(c); return keys && keys[popKey.k] ? shownNum(C.view(c, keys).val(popKey.k)) : ''; };
  const boxText = (el, f, sel) => el === $('pop') ? popText() : fieldText(f, sel);
  // Until something is typed, clicking or sweeping in a box keeps the whole old number highlighted, so typing always replaces it
  function keepAll(el) { el.addEventListener('mousedown', e => { if (!e.button && document.activeElement === el && el.value === el.dataset.was) { e.preventDefault(); el.select(); } }); }
  keepAll($('pop'));
  $('pop').title = brief('Type, or use the arrow keys. Alt: tiny steps. Shift: big steps.');
  $('pop').addEventListener('keydown', e => {
    const el = $('pop'); e.stopPropagation();
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); return arrow('keyValue', el, arrowStep(e, 'keyValue')); }
    if (e.ctrlKey && e.keyCode === 90 && !nudge && el.value === el.dataset.was) { e.preventDefault(); closePop(); cv.focus(); return history(e.shiftKey); }
    if (e.key === 'Escape') { dropNudge(); closePop(); cv.focus(); refresh(); }
    if (e.key === 'Enter') { const pending = !!nudge; closePop(); cv.focus(); if (!pending && el.value !== el.dataset.was) enter('keyValue', el.value); }
  });
  $('pop').addEventListener('blur', () => { closePop(); if (nudge && nudge.el === $('pop')) endNudge(); });

  ['keydown', 'keyup'].forEach(n => window.addEventListener(n, e => { if (e.key === 'Control' && retiming && !drag && over && S && S.comp) overRetime(mouse, e.ctrlKey); if (drag && drag.type === 'field' && drag.go && e.key === 'Control') fieldDrag(drag, e.ctrlKey); if (drag && drag.type === 'grip' && drag.go && /Control|Shift/.test(e.key)) { drag.mods = { ctrlKey: e.ctrlKey, shiftKey: e.shiftKey }; dragGrip(drag, mouse, drag.mods); dirty = true; fieldsUI(); } }));

  // ---------- keys ----------
  const typing = () => /INPUT|TEXTAREA/.test(document.activeElement.tagName);
  window.addEventListener('keydown', e => {
    if (typing()) return;
    const k = e.keyCode;
    if (k === 18) { e.preventDefault(); return; } // Alt alone would open the menu bar
    if (e.ctrlKey && !e.altKey && !e.shiftKey && k === 65) { e.preventDefault(); return selectAll(); }
    if (e.ctrlKey && !e.altKey && k === 67) { e.preventDefault(); return ready(copy); }
    if (e.ctrlKey && !e.altKey && k === 86) { e.preventDefault(); return ready(pasteKeys); }
    if (e.ctrlKey && !e.altKey && k === 90) { e.preventDefault(); return history(e.shiftKey); }
    if ((k === 37 || k === 39) && !e.ctrlKey) { e.preventDefault(); if (S && S.comp && (nudge || (!drag && count()))) arrow('keyTime', null, arrowStep(e, 'keyTime')); return; }
    if (e.ctrlKey || e.altKey) return;
    if (k === 49 || k === 50) held[k - 48] = true;
    else if (k === 69) { if (!e.repeat) ready(() => shape(e.shiftKey ? 'flow' : 'smooth')); }
    else if (k === 72) { if (!e.shiftKey) frameAll(); else if (!e.repeat && !drag) glideTo(() => fitWork(true), null, QUICK); }
    else if (k === 83) { glideTo(() => fit(true), null, QUICK); ownView = true; }
    else if (k === 32) { e.preventDefault(); if (!e.repeat && !space && !drag && S && S.comp) holdSpace(); } // play and stop from here: a space bar that goes to After Effects takes the keyboard along, and then no other key reaches the panel
    else if (k === 70 && e.shiftKey) { e.preventDefault(); if (S && S.comp && S.work && !drag) sendTime(S.work[0]); } // to the in point
    else if ((k === 70 || k === 71) && !e.shiftKey) { e.preventDefault(); if (S && S.comp && !drag) { const at = (S.t + S.start) / S.fd, f = k === 70 ? Math.ceil(at - .01) - 1 : Math.floor(at + .01) + 1; sendTime(C.clamp(f * S.fd - S.start, 0, S.dur - S.fd)); } } // as in Cinema 4D: F one frame back, G one forward
    else if (k === 46 || k === 8) { e.preventDefault(); ready(() => { if (count() && !busy && !settling && !drag) { const r = C.removeKeys(selection()); sweep = { at: performance.now(), list: shown.filter(c => r.has(c.uid) && c.prop.keys.length).map(c => ({ c, keys: c.prop.keys })) }; remember(r); write(r, 'Delete keyframes', new Map()); } }); }
    else if (k === 27) { if (!$('menu').hidden) return closeMenu(); if (nudge) { dropNudge(); layersUI(); } else if (drag) { const home = drag.home; if (home) glideTo(() => { V = home; }); drag = null; preview = null; frozen = null; document.body.classList.remove('scrub'); layersUI(); } else if (retiming) setRetime(false); else picked = new Map(); refresh(); }
  });
  window.addEventListener('keypress', e => { if (e.altKey && !typing()) e.preventDefault(); });
  window.addEventListener('keyup', e => { if (e.altKey && !typing()) e.preventDefault(); if (e.keyCode === 32 && space) { e.preventDefault(); dropSpace(true); } if (e.keyCode === 49 || e.keyCode === 50) held[e.keyCode - 48] = false; if (e.keyCode === 18) e.preventDefault(); });
  window.addEventListener('blur', () => { held = {}; grab = false; dropSpace(false); Boot.note('keyboard left the panel'); });
  window.addEventListener('focus', () => Boot.note('keyboard back in the panel'));
  $('undo').onclick = () => { history(false, true); cv.focus(); }; $('redo').onclick = () => { history(true, true); cv.focus(); };

  // ---------- edits from buttons and boxes ----------
  function shape(type) {
    if (busy || settling || drag) return;
    let sel = selection();
    if (!sel.size && focus.size) sel = new Map(shown.filter(c => focus.has(c.id)).map(c => [c, c.prop.keys.map((_, i) => i)]));
    if (!sel.size) return Boot.say('Select some keyframes, or click a property on the left.');
    const r = C.setType(sel, type); if (!r.size) return Boot.say('Text keyframes always hold in After Effects, so they cannot be eased.');
    write(r, { linear: 'Linear', smooth: 'Smooth', flow: 'Continuous smooth', step: 'Step' }[type], null);
  }
  ['linear', 'smooth', 'flow', 'step'].forEach(t => { $(t).onclick = () => { shape(t); cv.focus(); }; });
  let clip = null;
  function copy() {
    const sel = selection(); if (!sel.size) return Boot.say('Select the keyframes to copy first.');
    const next = C.copy(sel); if (!next) return Boot.say('Text keyframes cannot be copied here. Use After Effects for those.');
    clip = next; const n = next.items.reduce((q, x) => q + x.keys.length, 0); Boot.say(n + (n === 1 ? ' keyframe' : ' keyframes') + ' copied.');
  }
  async function pasteValues() {
    if (busy || settling || drag) return; if (!clip) return Boot.say('Copy some keyframes first.');
    if (clip.items.every(x => x.kind === 't')) return Boot.say('From masks, paths and colours only the easing can be pasted.');
    const sel = selection();
    if (sel.size) {
      const r = C.pasteValues(clip, sel, opt.pasteRel);
      return r ? write(r, 'Paste values', null) : Boot.say('Masks, paths and colours have no numbers to paste onto.');
    }
    return pasteOn(false);
  }
  // Ctrl+V: the copied keyframes again, with their values and easing, starting at the time line
  function pasteKeys() {
    if (busy || settling || drag) return; if (!clip) return Boot.say('Copy some keyframes first (Ctrl+C).');
    const on = ids(), home = clip.layers, back = !on.length || home.every(x => on.includes(x)), own = !opt.pasteRel && back ? C.stillThere(clip, curves) : null; // back: to where they came from, even with more layers selected
    if (own) {
      const dT = S.t - clip.t0; if (Math.abs(dT) < S.fd / 10) return Boot.say('The copied keyframes are already at this time. Move the time line first.');
      const r = C.duplicateKeys(own, [...own.keys()][0], dT, 0, true), n = clip.items.reduce((q, x) => q + x.keys.length, 0); Boot.say(n + (n === 1 ? ' keyframe' : ' keyframes') + ' pasted.'); return write(r, 'Paste keyframes', new Map([...own.keys()].map(c => [c.id, r.get(c.uid).filter(k => k.mark).map(k => k.t)])));
    }
    if (clip.items.every(x => x.kind === 't')) return Boot.say('Keyframes of masks, paths and colours can only be pasted on the layer they came from.');
    return pasteOn(true, back && on.length ? home : on);
  }
  async function pasteOn(eased, on = ids()) { // as new keyframes at the time line, on the same parameters of the selected layers
    if (!on.length) return Boot.say('Select a layer to paste onto.');
    busy = true; let r = null;
    try { r = await Host.call('paste', { comp: S.comp, t: S.t, relative: opt.pasteRel, targets: C.pasteNew(clip, on, eased), label: eased ? 'Paste keyframes' : 'Paste values' }); }
    catch (e) { Boot.say(e.message, true); }
    busy = false; wanted = null; const was = ranges(), sig = viewSig; focus = new Set(); await read(ids()); if (!r) return;
    picked = new Map();
    r.made.forEach(m => shown.forEach(c => { if (c.uid === m.layer + ':' + m.path.join('.') && (!m.dims || c.dims.some(d => m.dims.includes(d)))) picked.set(c.id, m.times); }));
    if (r.missed.length) Boot.say('Skipped, no matching property: ' + r.missed.join(', '), true);
    if (viewSig === sig) reframe(was); refresh();
  }
  function pasteEasing() {
    if (busy || settling || drag) return; if (!clip) return Boot.say('Copy some keyframes first.');
    const sel = selection(); if (!sel.size) return Boot.say('Select the keyframes that should get the easing.');
    write(C.pasteEasing(clip, sel), 'Paste easing', null);
  }
  function flip(time) {
    if (busy || settling || drag) return;
    const sel = selection(); if (!sel.size) return Boot.say('Select the keyframes to flip first.');
    const r = time ? C.flipTime(sel) : C.flipValues(sel, opt.pivot);
    if (!r) return Boot.say(time ? 'Select at least two keyframes at different times.' : 'Separate X and Y first to flip Position values.');
    if (r.clipped) Boot.say('Some values went past what After Effects allows, so they stop at the limit.');
    let map = null;
    if (time) { let a = Infinity, b = -Infinity; picked.forEach(l => l.forEach(t => { a = Math.min(a, t); b = Math.max(b, t); })); map = new Map([...picked].map(([id, l]) => [id, l.map(t => a + b - t)])); }
    write(r, time ? 'Flip time' : 'Flip values', map);
  }
  $('flipT').onclick = () => { cv.focus(); flip(true); };
  // A button with choices: a click does what was chosen last, holding it (or a right-click) shows all of them; let go on a line, or click it, to choose
  function holdMenu(b, title, ways, now, click, choose) {
    let timer = 0, held = false; const tip = b.title, label = () => { b.title = brief(tip + '. Hold for more.'); };
    const open = () => {
      held = true; closeMenu(); const m = $('menu'), h = document.createElement('h4'), col = document.createElement('div'), r = b.getBoundingClientRect(); h.textContent = title; m.textContent = '';
      ways.forEach(([way, text, about]) => { const o = document.createElement('button'); o.textContent = text; o.title = brief(about || ''); o.dataset.way = way; if (now() === way) o.className = 'on'; const go = e => { if (e.button) return; closeMenu(); cv.focus(); choose(way); label(); }; o.onmouseup = go; o.onclick = e => { if (!e.detail) go(e); }; col.append(o); }); // detail 0: chosen with the keyboard
      m.append(h, col); m.hidden = false; m.style.left = Math.max(4, Math.min(r.left, innerWidth - m.offsetWidth - 6)) + 'px'; m.style.top = r.bottom + 3 + 'px';
    };
    b.addEventListener('mousedown', e => { if (e.button) return; held = false; clearTimeout(timer); timer = setTimeout(open, 300); });
    window.addEventListener('mouseup', () => clearTimeout(timer)); b.addEventListener('mouseleave', () => clearTimeout(timer));
    b.addEventListener('contextmenu', e => { e.preventDefault(); clearTimeout(timer); open(); });
    b.onclick = () => { if (held) { held = false; return; } cv.focus(); click(); }; label();
  }
  if (!['mid', 'low', 'high'].includes(opt.pivot)) opt.pivot = 'mid';
  holdMenu($('flipV'), 'Flip values', [['mid', 'Around middle'], ['low', 'Around lowest'], ['high', 'Around highest']], () => opt.pivot, () => flip(false), way => { opt.pivot = way; save(); flip(false); });
  $('copy').onclick = () => { copy(); cv.focus(); }; $('pasteV').onclick = () => { cv.focus(); pasteValues(); }; $('pasteE').onclick = () => { cv.focus(); pasteEasing(); };
  /* What a number box acts on. On the right: every selected keyframe. In the list: the selected keyframes of that parameter,
     or with none selected the value at the playhead, which gets a keyframe if there is none yet. */
  function target(el) {
    if (!el || !el.curve) return selection();
    const c = curveOf(el.curve); if (!c || c.kind !== 'n') return new Map();
    const ks = selIdx(c); if (ks.length) return new Map([[c, ks]]);
    const k = keyNow(c); if (k >= 0) return new Map([[c, [k]]]);
    const t = Math.round((S.t + S.start) / S.fd) * S.fd - S.start, made = C.insertKey(c, t); if (!made) return new Map();
    const keys = made.get(c.uid), looped = C.loopedAt(c, c.prop.keys, t); if ((c.prop.loop || []).join('') && (t < c.prop.keys[0].t || t > c.prop.keys[c.prop.keys.length - 1].t)) c.dims.forEach(d => { keys.find(q => q.ins).v[d] = looped; }); // start from the number that was showing
    return new Map([[Object.assign({}, c, { prop: Object.assign({}, c.prop, { keys }) }), [keys.findIndex(q => q.ins)]]]);
  }
  const keyNow = c => c.prop.keys.findIndex(k => Math.abs(k.t - S.t) < S.fd / 2);
  const selectedAfter = (el, r) => el && el.curve && !(picked.get(el.curve) || []).length ? undefined : timesAfter(r);
  function enter(field, text, el) {
    const x = C.parseEntry(/Influence/.test(field) ? String(text).replace(/%\s*$/, '') : /Time/.test(field) ? String(text).replace(/f\s*$/i, '') : text), sel = target(el);
    if (!x) { Boot.say('Type a number, such as 12 or -5. To add or take away, type +=5 or -=5.'); return refresh(); }
    if (!sel.size || busy || settling) return refresh();
    const r = C.setField(sel, field, x, S.fd, S.start); write(r, 'Set value', selectedAfter(el, r));
  }
  const NAMES = { keyTime: 'Key Time', keyValue: 'Key Value', leftTime: 'Left Time', leftValue: 'Left Value', rightTime: 'Right Time', rightValue: 'Right Value', leftInfluence: 'Left Influence', rightInfluence: 'Right Influence' };
  const shownNum = x => num(Math.abs(x) < 5e-3 ? 0 : x, 2).replace('-', '\u2212');
  const RANK = f => /Value/.test(f) ? 0 : /Time/.test(f) ? 1 : 2; // value, time, influence
  C.FIELDS.slice().sort((a, b) => RANK(a) - RANK(b)).forEach(f => {
    const l = document.createElement('label'), i = document.createElement('input'); l.textContent = /Time/.test(f) ? 'Time' : /Value/.test(f) ? 'Value' : 'Influence'; l.className = /Influence/.test(f) ? 'pair' : /(left|right)Value/.test(f) ? 'alone' : ''; // below each other: value on a line of its own, time and influence, the sideways part, together
    l.addEventListener('click', e => { if (e.target !== i) e.preventDefault(); }); // a drag that ends on the word above must not count as a click in the box
    i.id = 'f_' + f; i.placeholder = '\u2013'; i.setAttribute('aria-label', NAMES[f]); l.appendChild(i); $(f.replace(/Time|Value|Influence/, '') + 'Box').appendChild(l);
    l.addEventListener('mouseenter', () => { overField = f; dirty = true; }); l.addEventListener('mouseleave', () => { overField = ''; dirty = true; });
    if (f === 'keyValue') { const u = document.createElement('span'); u.id = 'unit'; u.className = 'unit'; l.append(u); i.addEventListener('input', () => unitUI()); }
    if (f !== 'keyValue') { const u = document.createElement('span'); u.className = 'unit after'; l.append(u); i.addEventListener('input', () => unitUI()); }
    wire(i, f);
  });
  // How far the selected keyframes are apart, in the two ways After Effects writes time, 00025 and 0:00:01:00: with more than two from the first to the last, each step in the hint
  const pad = (n, w) => String(n).padStart(w, '0');
  function longFrames(d) { const [n, part] = shownNum(d / S.fd).split('.'); return pad(n, 5) + (part ? '.' + part : ''); }
  function timecode(d) { const base = Math.max(1, Math.round(1 / S.fd)), f = Math.floor(d / S.fd + .01), s = Math.floor(f / base); return Math.floor(s / 3600) + ':' + pad(Math.floor(s / 60) % 60, 2) + ':' + pad(s % 60, 2) + ':' + pad(f % base, base > 100 ? 3 : 2); }
  function lengthUI(sel) {
    const ts = [], o = $('length'); sel.forEach((ks, c) => { const keys = keysOf(c); keys.forEach(k => { if (C.isPicked(keys, k, ks)) ts.push(k.t); }); }); ts.sort((a, b) => a - b);
    const at = ts.filter((t, i) => !i || t - ts[i - 1] > 5e-4); o.textContent = ''; o.title = '';
    if (ts.length < 2) return; const b = document.createElement('b'); b.textContent = 'Length  '; o.append(b);
const all = at[at.length - 1] - at[0], u = document.createElement('u'); u.textContent = '\u202fF'; o.append(longFrames(all), u, '  /  ' + timecode(all));
    o.title = brief('Length of the selection' + (at.length > 2 ? '. In between: ' + at.slice(1, 21).map((t, i) => shownNum((t - at[i]) / S.fd) + ' F').join(', ') + (at.length > 21 ? ', \u2026' : '') : ''));
  }
  function wire(i, f) {
    i.title = brief('Drag, or click to type. Alt: tiny steps. Shift: big steps. Ctrl: whole numbers' + (/Value/.test(f) ? ', and mirrors curves going down.' : '.'));
    // Drag right to raise the number, left to lower it. A plain click types instead.
    i.addEventListener('mousedown', e => {
      if (e.button || i.disabled || document.activeElement === i) return;
      e.preventDefault(); if (busy || settling || drag) return;
      closePop(); if (typing()) document.activeElement.blur();
      drag = { type: 'field', field: f, el: i, x: e.clientX, total: 0, sel: target(i) };
      frozen = new Map(shown.map(c => [c.id, rangeNow(c)]));
    });
    i.addEventListener('focus', () => { if (!moving) i.select(); }); keepAll(i);
    i.addEventListener('keydown', e => {
      e.stopPropagation();
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); return arrow(f, i, arrowStep(e, f)); }
      if (e.ctrlKey && e.keyCode === 90 && !nudge && i.value === i.dataset.was) { e.preventDefault(); i.blur(); cv.focus(); return history(e.shiftKey); }
      if (e.key === 'Escape') dropNudge();
      if (e.key === 'Enter') { i.dataset.go = 1; i.blur(); cv.focus(); } if (e.key === 'Escape') { i.value = i.dataset.was; i.blur(); } });
    i.addEventListener('blur', () => { if (moving) return; if (nudge && nudge.el === i) { delete i.dataset.go; return endNudge(); } const go = i.dataset.go; delete i.dataset.go; if (go && i.value !== i.dataset.was) enter(f, i.value, i); else { if (i.curve) i.value = i.dataset.was; fieldsUI(); } });
  }
  function fieldText(f, sel) {
    const vals = [];
    sel.forEach((ks, c) => { const keys = keysOf(c), now = Object.assign({}, c, { prop: Object.assign({}, c.prop, { keys }) }); keys.forEach((key, k) => { if (C.isPicked(keys, key, ks)) { const v = C.readField(now, k, f, S.fd, S.start); if (v !== null) vals.push(shownNum(v)); } }); });
    return !vals.length ? '' : vals.every(v => v === vals[0]) ? vals[0] : 'mixed';
  }
  // Arrow keys in a box: the graph follows at once, and a run of presses is written as one undo step. Without a box (el is null): left and right in the graph move the keyframes
  let nudge = null;
  const arrowStep = (e, f) => (/Up|Right/.test(e.key) ? 1 : -1) * (e.shiftKey ? 10 : e.altKey ? (f === 'keyTime' && !opt.free ? 1 : .1) : 1);
  function arrow(f, el, step) {
    if (!nudge) nudge = { f, el, total: 0, sel: null, typed: el && el.value !== el.dataset.was ? C.parseEntry(el.value) : null };
    nudge.total += step; clearTimeout(nudge.timer); showNudge();
  }
  function showNudge() {
    const n = nudge; if (!n) return;
    if (!n.sel) {
      if (busy || settling || drag) { n.timer = setTimeout(showNudge, 25); return; }
      n.sel = target(n.el); if (!n.sel.size) { nudge = null; return; } drag = { type: 'nudge', sel: n.sel, field: n.f }; frozen = new Map(shown.map(c => [c.id, rangeNow(c)]));
    }
    const sum = (n.typed ? n.typed.x : 0) + n.total, x = n.f === 'keyTime' ? timeStep(sum) : Math.round(sum * 100) / 100;
    preview = C.setField(n.sel, n.f, { rel: n.typed ? n.typed.rel : true, x }, S.fd, S.start); drag.tip = preview && fieldTip(n.sel, n.f, n.typed && !n.typed.rel ? null : x);
    if (n.el) n.el.value = boxText(n.el, n.f, n.sel); dirty = true; fieldsUI(); n.timer = setTimeout(endNudge, 400);
  }
  async function endNudge() {
    const n = nudge; if (!n) return; clearTimeout(n.timer);
    if (!n.sel) { n.timer = setTimeout(endNudge, 25); return; }
    if (preview) { haunt(); tipUI(); stay(); } nudge = null; drag = null; const r = preview; await write(r, n.el ? 'Set value' : 'Move keyframes', selectedAfter(n.el, r));
    if (n.el && document.activeElement === n.el && !nudge) { n.el.value = n.el.dataset.was = n.el.curve ? rowText(n.el.curve) : boxText(n.el, n.f, selection()); n.el.select(); }
  }
  function dropNudge() { if (!nudge) return; clearTimeout(nudge.timer); if (nudge.sel) { const home = drag && drag.home; if (home) glideTo(() => { V = home; }); ghost = null; drag = null; preview = null; frozen = null; } nudge = null; dirty = true; }
  // The number beside each parameter in the list. The boxes themselves are kept while the list is rebuilt, so typing in one is never interrupted.
  let moving = false; const boxes = new Map();
  function rowText(id) {
    const c = curveOf(id); if (!c) return '';
    const now = keysOf(c).length ? keysOf(c) : c.prop.keys, ks = keysOf(c).length ? selIdx(c) : []; if (!now.length) return ''; // the last one was just deleted: the value stays
    return ks.length ? fieldText('keyValue', new Map([[c, ks]])) : shownNum(C.loopedAt(c, now, S.t));
  }
  function rowBox(c) {
    let i = boxes.get(c.id); if (!i) { i = document.createElement('input'); i.curve = c.id; i.className = 'val'; wire(i, 'keyValue'); boxes.set(c.id, i); }
    i.setAttribute('aria-label', c.name + ' value'); return i;
  }
  // A column of its own, so the numbers stay lined up
  function unitMark(c) { const u = document.createElement('u'); u.textContent = UNIT[c.prop.unit] || ''; return u; }
  function rowsUI() {
    if (!S || !S.comp) return;
    $('layers').querySelectorAll('.pr[data-curve]').forEach(q => { const c = curveOf(q.dataset.curve); q.classList.toggle('ring', !focus.has(q.dataset.curve) && !(c && selIdx(c).length)); });
    boxes.forEach((i, id) => {
      if (!i.isConnected) return; const c = curveOf(id); if (!c) return;
      i.classList.toggle('set', selIdx(c).length > 0 || keyNow(c) >= 0); if (document.activeElement === i) return;
      const text = rowText(id); if (i.value !== text) i.value = text; i.dataset.was = text; const u = i.nextElementSibling; if (u && u.tagName === 'U') u.style.visibility = text === 'mixed' ? 'hidden' : '';
    });
  }
  // Right after the value: what it stands for. Keyframes without a number show what they are instead.
  const SIGNS = { path: ['Path', 'M3 12.5C3 6 7 3.5 13 3.5M1.5 11h3v3h-3zM11.5 2h3v3h-3z'], colour: ['Colour', 'M8 2C5 6 3.8 7.8 3.8 10a4.2 4.2 0 0 0 8.4 0C12.2 7.8 11 6 8 2z'], text: ['Text', 'M3 5V3h10v2M8 3v10.5M6 13.5h4'] };
  function unitUI(sel = selection()) {
    const el = $('f_keyValue'), box = $('unit'), all = [...new Set([...sel.keys()].map(c => c.prop.unit || ''))], u = all.length === 1 ? all[0] : '', sign = SIGNS[u];
    // Behind every other number: frames for times, percent for influences, and for the values of the handles what the parameter has
    document.querySelectorAll('#fields .after').forEach(b => {
      const f = b.parentElement.querySelector('input'), v = f.value, what = /Time/.test(f.id) ? 'F' : /Influence/.test(f.id) ? '%' : UNIT[u]; b.textContent = ''; b.dataset.unit = what === '\u00b0' ? 'deg' : ''; // a space before all but the degree sign
      if (what && v && v !== 'mixed') { const i = document.createElement('i'); i.textContent = v; b.append(i, what); }
    });
    box.dataset.unit = u; box.title = sign ? sign[0] : ''; el.placeholder = sign ? '' : '\u2013'; box.textContent = '';
    if (sign) box.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="' + sign[1] + '"/></svg>';
    else if (UNIT[u] && el.value && el.value !== 'mixed') { const i = document.createElement('i'); i.textContent = el.value; box.append(i, UNIT[u]); }
  }
  function fieldsUI() {
    const sel = selection(); let spatial = false;
    sel.forEach((ks, c) => { if (c.kind === 's') spatial = true; }); $('break').classList.toggle('on', C.broken(sel));
    C.FIELDS.forEach(f => {
      const el = $('f_' + f), text = fieldText(f, sel);
      if (document.activeElement === el) return;
      el.disabled = !text || (f === 'keyValue' && spatial && sel.size === 1);
      el.value = text; el.dataset.was = text;
    });
    unitUI(sel); lengthUI(sel);
    const anyS = shown.some(c => c.kind === 's');
    $('note').textContent = !count() ? 'Select keyframes to see their numbers. Time is in frames.' : [...selection().keys()].every(c => c.kind === 't') ? 'Mask, path, colour and text keyframes: change their timing here, and the easing of all but text. The height is just the keyframe number.' : anyS ? 'Joined Position is shown as distance along its path, so only its timing and easing can be edited.' : count() + (count() === 1 ? ' keyframe' : ' keyframes') + ' selected. Time is in frames.';
    $('separate').hidden = !shown.some(c => c.kind === 's' && c.prop.lead);
  }
  // ---------- loops ----------
  // A right-click on a parameter in the list says what happens before its first and after its last keyframe. On one of several chosen parameters it is about all of those.
  const LOOPS = [['', 'Hold'], ['continue', 'Continue'], ['cycle', 'Repeat'], ['offset', 'Offset repeat'], ['pingpong', 'Oscillate']], loopName = t => LOOPS.find(x => x[0] === t)[1];
  // Each kind has its own sign, in the list and in the menu: level, straight on, round again, a staircase, back and forth
  const LOOPSIGN = { '': 'M2 8h12', continue: 'M2 13L13 3.5M7.5 3h6v6', cycle: 'M13.2 8.6A5.3 5.3 0 1 1 11.6 4.2M12.2 1v3.6H8.6', offset: 'M1.5 14h4V9.7h4V5.4h4V1.5', pingpong: 'M1.2 12.5L4.6 3.5L8 12.5L11.4 3.5L14.8 12.5' };
  function loopSign(type) { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); s.setAttribute('viewBox', '0 0 16 16'); s.setAttribute('aria-hidden', 'true'); s.dataset.loop = type; p.setAttribute('d', LOOPSIGN[type]); s.append(p); return s; }
  function loopMark(c, row) { // on looped parameters: one sign, or two when before and after are different
    const l = c.prop.loop; if (!l || !l.join('')) return; const m = document.createElement('em'); m.className = 'lp'; [...new Set(l.filter(Boolean))].forEach(t => m.append(loopSign(t)));
    m.title = [l[0] && 'Before: ' + loopName(l[0]), l[1] && 'After: ' + loopName(l[1])].filter(Boolean).join(', '); row.append(m);
  }
  async function setLoop(list, side, type) {
    list = [...new Map(list.filter(c => c.prop.keys.length > 1).map(c => [c.uid, c])).values()]; if (!list.length) return Boot.say('A loop needs a parameter with at least two keyframes.');
    if (busy || settling || drag) return;
    busy = true; Boot.say(''); let done = false;
    try {
      const r = await Host.call('loop', { comp: S.comp, before: side ? null : type, after: side ? type : null, ops: list.map(c => ({ layer: c.layer, path: c.prop.path, name: c.prop.name, n: c.prop.keys.length })) }); done = true;
      if (r.own.length) Boot.say([...new Set(r.own)].join(', ') + ' already has its own expression in After Effects, so it was left alone.'); else if (r.failed.length) Boot.say('After Effects cannot loop ' + [...new Set(r.failed)].join(', ') + '.');
    } catch (e) { Boot.say(e.message, true); }
    busy = false; wanted = null; await read(ids());
    const away = [...new Set(list.map(c => c.layer))].filter(id => !ids().includes(id)); if (done && away.length) await learnValues(away);
  }
  function closeMenu() { $('menu').hidden = true; document.querySelectorAll('.pr.menu,#shelf .menu').forEach(r => r.classList.remove('menu')); }
  $('layers').addEventListener('contextmenu', e => {
    e.preventDefault(); closeMenu(); const row = e.target.closest('.pr'), id = row && (row.dataset.curve || row.dataset.kept), c = id && curveOf(id); if (!c || busy || settling || drag) return;
    const list = focus.has(id) && focus.size > 1 ? curves.filter(x => focus.has(x.id)) : [c], m = $('menu'), h = document.createElement('h4'); h.textContent = list.length > 1 ? list.length + ' parameters' : c.name; m.textContent = ''; m.append(h);
    [['Before first keyframe', 0], ['After last keyframe', 1]].forEach(([title, side]) => {
      const col = document.createElement('div'), t = document.createElement('i'); t.textContent = title; col.append(t); col.dataset.side = side;
      LOOPS.forEach(([type, name]) => { const b = document.createElement('button'); b.append(loopSign(type), name); b.dataset.type = type; if (list.every(x => x.prop.loop && x.prop.loop[side] === type)) b.className = 'on'; b.onclick = () => { closeMenu(); cv.focus(); setLoop(list, side, type); }; col.append(b); }); m.append(col);
    });
    document.querySelectorAll('#layers .pr').forEach(r => { if (list.some(x => x.id === (r.dataset.curve || r.dataset.kept))) r.classList.add('menu'); });
    m.hidden = false; m.style.left = Math.max(4, Math.min(e.clientX + 2, innerWidth - m.offsetWidth - 6)) + 'px'; m.style.top = Math.max(4, Math.min(e.clientY + 2, innerHeight - m.offsetHeight - 6)) + 'px';
  });
  window.addEventListener('mousedown', e => { if (!$('menu').hidden && !$('menu').contains(e.target)) closeMenu(); }, true);
  window.addEventListener('wheel', closeMenu, true); window.addEventListener('blur', closeMenu); $('menu').addEventListener('contextmenu', e => e.preventDefault());
  $('separate').onclick = async () => {
    if (busy || settling || drag) return;
    $('separate').classList.remove('hint'); Boot.say('');
    const ops = shown.filter(c => c.kind === 's' && c.prop.lead).map(c => ({ layer: c.layer, path: c.prop.path, name: c.prop.name, n: c.prop.keys.length, dims: C.separated(c.prop, c.prop.is3d ? 3 : 2) }));
    focus = new Set(); busy = true;
    try { await Host.call('separate', { comp: S.comp, ops }); } catch (e) { Boot.say(e.message, true); }
    busy = false; wanted = null; await read(ids());
  };

  // ---------- layer list ----------
  const shut = new Set(); // the same while filtering; every new filter starts with all of them open
  const seen = new Set(); // layers that have been selected; they stay open in the list afterwards, until their arrow is clicked
  const closed = new Set(); // layers whose parameters are folded away in the list; their curves stay in the graph
  const PIN = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5.5 2h5M6.5 2v4.5L4 9.5h8L9.5 6.5V2M8 9.5V14"/></svg>';
  function pinSign(key, on, some) { const b = document.createElement('b'); b.className = 'pin' + (on ? ' on' : some ? ' some' : ''); b.dataset.pin = key; b.innerHTML = PIN; b.title = on ? 'Unpin' : 'Pin: keep in the graph'; return b; }
  $('flat').onclick = () => { opt.flat = !opt.flat; save(); toggles(); layersUI(); learnNames(); learnValues(); cv.focus(); };
  // The part of a layer's name that stays readable when it is too long for its place: the last word or number, or else the last letters
  function nameEnd(name) { const m = /[\s_.\-]*[^\s_.\-]{1,7}[\])]?$/.exec(name), end = m ? m[0] : ''; return end && end.length < name.length && /^[\s_.\-]/.test(end) ? end : name.slice(-5); }
  function clipped(el, name, end = nameEnd(name)) { const head = document.createElement('i'), tail = document.createElement('i'); head.textContent = name.slice(0, name.length - end.length); tail.textContent = end; el.append(head, tail); }
  const pen = document.createElement('canvas').getContext('2d'); let widest = 0; // of the short names, so that the layer names beside them start in one line
  function textWidth(t) { pen.font = '11.5px "Segoe UI",sans-serif'; return pen.measureText(t).width; }
  function layersUI() {
    widest = 0;
    const live = document.activeElement && document.activeElement.curve ? document.activeElement : null, caret = live && [live.selectionStart, live.selectionEnd]; moving = true;
    const box = $('layers'), top = box.scrollTop, f = document.createDocumentFragment(); box.textContent = '';
    if (S && S.comp) {
      const on = new Set(ids()), finding = C.hasTerms(filter), pinnedNow = new Set(pinned());
      S.layers.forEach(L => {
        const held = pinnedNow.has(L.id); if (opt.live && (!on.has(L.id) || (livePick && !curves.some(c => c.layer === L.id && inLive(c))))) return; // Live: the list, too, only has what is selected in After Effects
        if (lock ? !held : !localStorage.every && !on.has(L.id) && !held && hasKeys[L.id] === false) return;
        if (C.hasTerms(filter) && called[L.id] && !called[L.id].some(n => C.nameMatches(n.name, filter))) return; // nothing in this layer has that name
        const r = document.createElement('div'); r.className = 'ly' + (on.has(L.id) ? ' on' : ''); r.dataset.id = L.id;
        const n = document.createElement('span'); n.className = 'n'; n.textContent = L.i; const tw = document.createElement('b'), mine = (on.has(L.id) || lock) && S.data.find(x => x.id === L.id), found = !mine && (finding || held || opt.flat || seen.has(L.id)) && called[L.id], open = (mine || found) && !(finding ? shut : closed).has(L.id); tw.className = 'tw'; tw.textContent = (mine && !mine.props.length) || (found && !found.length) ? '' : open ? '\u25BE' : '\u25B8'; tw.title = open ? 'Hide the parameters' : 'Show the parameters'; const s = document.createElement('span'); s.textContent = L.name; s.title = L.name; r.style.borderLeftColor = opt.colour === 'layer' ? layerColour(L.i) : LABELS[L.label] || layerColour(L.i); r.append(tw, n, s, pinSign('L' + L.id, pins.has('L' + L.id), held)); const slim = opt.flat || (opt.live && !!livePick); let begun = false; if (!slim) f.appendChild(r); // Without layer rows, or Live with single parameters selected: no rows for the layers, just their names next to the parameters
        if (!open && !slim || !mine && !found) return;
        const mark = opt.colour === 'layer' ? layerColour(L.i) : LABELS[L.label] || layerColour(L.i); // the layer's own colour, along its row and all of its parameters
        const line = (label, cls, colour) => { const q = document.createElement('div'); q.className = 'pr' + cls; q.style.borderLeftColor = mark; q.dataset.layer = L.id; const w = document.createElement('i'); w.className = 'sw'; w.style.color = colour; const t = document.createElement('span'); t.title = label; if (slim) { t.className = 'short'; clipped(t, label, / > /.test(label) ? undefined : ''); widest = Math.max(widest, textWidth(t.textContent)); } else t.textContent = label; q.append(w, t); if (slim) { q.classList.add('slim'); if (!begun) q.classList.add('first'); begun = true; const o = document.createElement('span'); o.className = 'from'; o.title = L.name; clipped(o, L.name); q.append(o); } f.appendChild(q); return q; };
        const fixed = label => line(label + ' (not editable here)', ' dim', '#555');
        const own = c => { const q = line(c.name, focus.has(c.id) ? ' on' : shown.includes(c) || !focus.size ? '' : ' off', c.color); q.dataset.curve = c.id; loopMark(c, q); if (c.kind === 'n') q.append(rowBox(c), unitMark(c)); q.append(pinSign(c.id, isPinned(c))); };
        if (found) { // layers that are not selected: parameters known by name only, a click selects their layer
          const times = {}; let place = 0; return found.forEach(n => {
            const nth = times[n.name] = (times[n.name] || 0) + 1, i = n.fixed ? 0 : place++; if (!C.nameMatches(n.name, filter)) return; if (n.fixed) return fixed(n.name);
            const c = kept.has(L.id) && kept.get(L.id).curves.filter(x => x.name === n.name)[nth - 1], here = c && isPinned(c) && curves.find(x => x.id === c.id); if (here) return own(here);
            const q = line(n.name, ' far', rowColour(L, n, nth, i)); q.dataset.name = n.name; q.dataset.nth = nth;
            if (c) { q.dataset.kept = c.id; loopMark(c, q); if (c.kind === 'n') q.append(rowBox(c), unitMark(c)); q.append(pinSign(c.id, isPinned(c))); }
          });
        }
        mine.props.forEach(p => {
          const cs = curves.filter(c => c.prop === p);
          if (cs.length) cs.forEach(c => { if (C.nameMatches(c.name, filter) && (!lock || isPinned(c)) && inLive(c)) own(c); }); else if (!lock && !(opt.live && livePick) && C.nameMatches(p.label, filter)) fixed(p.label);
        });
      });
    }
    box.appendChild(f); box.style.setProperty('--short', 'min(' + (Math.ceil(Math.max(widest, 20)) + 2) + 'px,max(56px,calc(100% - 144px)))'); box.scrollTop = top;
    if (live && live.isConnected) { live.focus({ preventScroll: true }); live.setSelectionRange(...caret); } moving = false;
    if (live && !live.isConnected) { dropNudge(); cv.focus(); }
    boxes.forEach((i, id) => { if (!i.isConnected && !curveOf(id)) boxes.delete(id); }); rowsUI();
  }
  // Filter: the search box above the layers
  function setFilter(text) {
    if (C.hasTerms(text) && !C.hasTerms(filter)) { called = {}; if (S && S.data) S.data.forEach(L => { called[L.id] = namesOf(L.props); }); } // start fresh, layers may have changed since
    if (text !== filter) shut.clear();
    filter = text; if ($('find').value !== text) $('find').value = text; refilter(); }
  let later = 0;
  function refilter() { clearTimeout(later); if (busy || settling || drag || reading) { later = setTimeout(refilter, 40); return; } if (S && S.comp) accept(S); }
  $('find').addEventListener('input', () => setFilter($('find').value));
  $('find').addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Escape') { e.preventDefault(); setFilter(''); cv.focus(); } if (e.key === 'Enter') cv.focus(); });
  // Escape empties the filter wherever the mouse or the cursor is. Only without a filter does it let go of the keyframes.
  window.addEventListener('keydown', e => {
    if (e.keyCode === 27 && !$('menu').hidden) { e.preventDefault(); e.stopImmediatePropagation(); return closeMenu(); }
    if (e.keyCode !== 27 || !$('find').value || e.target === $('find')) return;
    if (!typing()) { e.preventDefault(); e.stopImmediatePropagation(); setFilter(''); cv.focus(); return; }
    setTimeout(() => setFilter('')); // a number being typed is dropped first, as always
  }, true);
  // Double-click on a layer: type a new name for it. Enter or clicking away keeps it, Escape does not.
  let pressed = null, naming = null;
  function rename(id) {
    const L = S && S.layers && S.layers.find(x => x.id === id), row = document.querySelector('.ly[data-id="' + id + '"]'), el = $('rename'); if (!L || !row) return;
    const a = [...row.querySelectorAll('span:not(.n)')].find(x => x.textContent === L.name) || row, b = a.getBoundingClientRect(), r = row.getBoundingClientRect();
    naming = { id, was: L.name, comp: S.comp }; el.value = L.name; el.hidden = false; el.style.left = b.left - 7 + 'px'; el.style.top = r.top + 2 + 'px'; el.style.width = Math.max(60, r.right - b.left + 3) + 'px'; el.focus(); el.select();
  }
  async function endName(keep) {
    const n = naming, el = $('rename'), name = el.value.trim(); if (!n) return; naming = null; el.hidden = true;
    if (!keep || !name || name === n.was) return;
    while (busy || settling) await new Promise(ok => setTimeout(ok, 30));
    busy = true; Boot.say('');
    try { await Host.call('rename', { comp: n.comp, layer: n.id, name }); } catch (e) { Boot.say(e.message, true); }
    busy = false; await read(wanted ? wanted.list : ids());
  }
  $('rename').addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); endName(e.key === 'Enter'); cv.focus(); } });
  $('rename').addEventListener('blur', () => endName(true));
  $('layers').addEventListener('wheel', () => { if (naming) cv.focus(); }, { passive: true });
  // Everything here happens on release, so a press can still turn into a drag over several rows
  const list = $('layers'), listY = y => y - list.getBoundingClientRect().top + list.scrollTop;
  let aim = null; // parameters to select as soon as their layers have been read: { rows: curve ids, whole: layers whose every matching parameter counts, far: [layer, name, which one of that name] }
  function choose(ids2, then) {
    if (opt.live) { // the list follows After Effects, so a click only picks from what is there: a layer shows that one alone, the empty part takes everything out of the graph
      if (then) aim = then; else { focus = new Set(); blank = here(); }
      accept(S); return Promise.resolve();
    }
    if (lock) { // only the pinned ones are listed: a click on a layer shows that one alone, the empty part shows all of them again
      if (then) aim = then; else { focus = new Set(); if (ids2.length < pinned().length) curves.forEach(c => { if (ids2.includes(c.layer) && isPinned(c)) focus.add(c.id); }); }
      accept(S); return Promise.resolve();
    }
    focus = new Set(); aim = then || null; return Host.call('select', { ids: ids2 }).then(() => read(ids2)).catch(e => Boot.say(e.message, true));
  }
  // Selecting a layer in the list selects all of its parameters, with their keyframes, just like clicking each of them
  const chooseLayers = list => choose(list, list.length ? { rows: [], whole: list, far: [] } : null);
  // Ctrl+A: everything listed when the mouse is over the list, otherwise every keyframe in view
  let overList = false; $('left').addEventListener('mouseenter', () => { overList = true; }); $('left').addEventListener('mouseleave', () => { overList = false; });
  function selectAll() {
    if (busy || settling || drag || !S || !S.comp) return; // a routine check running right now is no reason to ignore it
    if (overList) { const all = [...list.querySelectorAll('.ly')].map(r => +r.dataset.id); if (all.length) return chooseLayers(all); const rows = [...list.querySelectorAll('.pr[data-curve],.pr[data-name]')]; return rows.length && reach(rows, false); } // no layer rows: all the parameters listed
    picked = new Map(shown.filter(c => c.prop.keys.length).map(c => [c.id, allKeys(c.id)])); byList = true; refresh();
  }
  const allKeys = id => curves.find(x => x.id === id).prop.keys.map(k => k.t);
  list.addEventListener('mousedown', e => {
    if (e.button || busy || settling || drag || !S || !S.comp || e.clientX > list.getBoundingClientRect().left + list.clientWidth) return;
    if (e.target.tagName === 'INPUT') return;
    e.preventDefault(); cv.focus(); closePop(); const r = e.target.closest('.ly,.pr'), pin = e.target.closest('.pin'); if (pin) return void togglePin(pin.dataset.pin);
    if (r && e.target.className === 'tw' && e.target.textContent) {
      const id = +r.dataset.id, lit = r.classList.contains('on') ? [...list.querySelectorAll('.ly.on')].map(x => +x.dataset.id) : [id]; // on one of several highlighted layers: they all open or close together
      const flip = set => { const off = set.has(id); lit.forEach(x => off ? set.delete(x) : set.add(x)); return layersUI(); };
      if (C.hasTerms(filter)) return flip(shut);
      if (seen.has(id) && called[id] && !closed.has(id) && !ids().includes(id)) { closed.add(id); return layersUI(); } // closing never changes the selection
      if (!ids().includes(id)) { closed.delete(id); anchor = id; const keep = focus; choose(ids().concat(id)).then(() => { focus = keep; accept(S); }); return; }
      return flip(closed);
    }
    if (r && r.classList.contains('dim')) return;
    const twice = e.detail === 2 && !!r && !r.dataset.layer && r.dataset.id === pressed && !e.ctrlKey && !e.shiftKey; pressed = r && !r.dataset.layer ? r.dataset.id : null;
    drag = { type: 'list', twice, row: r, from: listY(e.clientY), y: e.clientY, x0: e.clientX, x: e.clientX, find: C.hasTerms(filter), kind: C.hasTerms(filter) ? '.ly,.pr[data-curve],.pr[data-name]' : r && r.dataset.layer ? '.pr[data-curve],.pr[data-name]' : '.ly,.pr[data-curve],.pr[data-name]', free: !C.hasTerms(filter) && !(r && r.dataset.layer), ctrl: e.ctrlKey, shift: e.shiftKey, hit: [] };
    const d = drag; d.timer = setInterval(() => { // keep going past the edge of a long list
      if (drag !== d) return clearInterval(d.timer);
      const b = list.getBoundingClientRect(), v = d.y < b.top ? -10 : d.y > b.bottom ? 10 : 0; if (d.go && v) { list.scrollTop += v; band(d); }
    }, 30);
  });
  // Select the parameters behind these rows; their layers are selected first where needed
  function reach(rows, add) {
    const mine = rows.filter(x => x.dataset.curve).map(x => x.dataset.curve), whole = rows.filter(x => x.dataset.id).map(x => +x.dataset.id), far = rows.filter(x => x.dataset.name).map(x => [+x.dataset.layer, x.dataset.name, +x.dataset.nth]);
    const must = new Set(whole.concat(far.map(x => x[0]))), got = [...new Set(rows.map(x => +(x.dataset.layer || x.dataset.id)))].filter(id => must.has(id) || ids().includes(id)), want = { rows: add ? [...focus, ...mine] : mine, whole, far };
    anchor = got[0]; if (lock || opt.live || got.every(id => ids().includes(id))) { aim = want; return accept(S); } // nothing turns off in After Effects
    return choose(add ? [...new Set(ids().concat(got))] : got, want);
  }
  function band(d) {
    const to = listY(d.y), a = Math.min(d.from, to), b = Math.max(d.from, to); d.hit = [];
    list.querySelectorAll(d.kind).forEach(r => { const top = listY(r.getBoundingClientRect().top), on = top < b && top + r.offsetHeight > a; if (on) d.hit.push(r); });
    list.querySelectorAll('.ly,.pr').forEach(r => r.classList.toggle('pick', d.hit.includes(r)));
    // The box itself, kept inside the visible part of the list
    if (!d.box) { d.box = document.createElement('div'); d.box.className = 'band'; list.append(d.box); }
    const r = list.getBoundingClientRect(), x = v => C.clamp(v - r.left, 0, list.clientWidth), y = v => C.clamp(v, list.scrollTop, list.scrollTop + list.clientHeight), l = x(Math.min(d.x0, d.x)), t = y(a);
    d.box.style.cssText = 'left:' + l + 'px;top:' + t + 'px;width:' + Math.max(1, x(Math.max(d.x0, d.x)) - l) + 'px;height:' + Math.max(1, y(b) - t) + 'px';
  }
  window.addEventListener('mousemove', e => { const d = drag; if (!d || d.type !== 'list') return; d.y = e.clientY; d.x = e.clientX; if (!d.go && Math.abs(listY(d.y) - d.from) < 5) return; d.go = true; band(d); });
  window.addEventListener('mouseup', () => {
    const d = drag; if (!d || d.type !== 'list') return; drag = null; clearInterval(d.timer); if (d.box) d.box.remove(); const r = d.row, add = d.ctrl || d.shift; // Shift or Ctrl adds to what is selected
    list.querySelectorAll('.pick').forEach(x => x.classList.remove('pick'));
    if (d.go && !d.hit.length) return;
    if (d.go && (d.find || d.free)) { // exactly the parameters the box touched; a layer's name stands for all of its parameters when none of them was touched
      const own = new Set(d.hit.filter(x => x.dataset.layer).map(x => x.dataset.layer)), hit = d.hit.filter(x => x.dataset.layer || !own.has(x.dataset.id));
      if (d.find || own.size) return reach(hit, add);
      if (hit.length > 1 || !r) { const got = hit.map(x => +x.dataset.id); anchor = got[0]; return chooseLayers(add ? [...new Set(ids().concat(got))] : got); }
    } else if (d.go && d.hit.length > 1) {
      if (d.hit.some(x => x.dataset.name)) return reach(d.hit, add);
      if (!add) { focus = new Set(); picked = new Map(); }
      d.hit.forEach(x => { focus.add(x.dataset.curve); picked.set(x.dataset.curve, allKeys(x.dataset.curve)); }); byList = true; return accept(S);
    }
    if (!r) { if (!add && (ids().length || lock)) { anchor = null; picked = new Map(); return choose([]); } return; } // a click in the empty part deselects everything
    if (r.dataset.name) return reach([r], add);
    if (r.dataset.curve) { // show this property alone with all its keyframes selected; click again to show everything
      const id = r.dataset.curve, off = focus.has(id) && (add || (focus.size === 1 && picked !== byLayer));
      if (!add) { focus = new Set(); picked = new Map(); }
      if (off) { focus.delete(id); picked.delete(id); if (!focus.size && opt.live) blank = here(); } else { focus.add(id); picked.set(id, allKeys(id)); }
      byList = true; return accept(S);
    }
    if (d.twice) return rename(+r.dataset.id); // the first click has already selected it
    const id = +r.dataset.id; let next = ids();
    if (d.shift && anchor !== null) { const all = [...document.querySelectorAll('.ly')].map(x => +x.dataset.id), a = all.indexOf(anchor), b = all.indexOf(id); if (a >= 0) next = all.slice(Math.min(a, b), Math.max(a, b) + 1); }
    else { anchor = id; next = d.ctrl ? next.includes(id) ? next.filter(x => x !== id) : next.concat(id) : [id]; }
    chooseLayers(next);
  });
  // Which layers have keyframes; the others stay out of the list unless they are selected. Looked up again after a change, with pauses in long compositions.
  let scanned = '', scanning = false, scanNext = 0;
  async function scanLayers() {
    if (localStorage.every || scanning || !S || !S.comp) return; // every: also list layers without keyframes, only used by the tests
    const comp = S.comp, all = S.layers.map(l => l.id), sig = comp + '|' + S.rev + '|' + all; if (sig === scanned || (performance.now() < scanNext && scanned.startsWith(comp + '|'))) return;
    scanning = true; const began = performance.now(); let news = false;
    try {
      for (let i = 0; i < all.length; i += 10) {
        const part = all.slice(i, i + 10), r = await Host.call('scan', { ids: part }); if (S.comp !== comp) return;
        part.forEach((id, j) => { if (r[j] !== undefined && hasKeys[id] !== r[j]) { hasKeys[id] = r[j]; news = true; } });
      }
      scanned = sig; if (news) layersUI();
    } finally { scanning = false; scanNext = performance.now() + Math.max(1000, 15 * (performance.now() - began)); }
  }

  // ---------- switches ----------
  $('equal').onclick = () => {
    cv.focus(); if (busy || settling || drag) return;
    const sel = selection(); if (!sel.size) return Boot.say('Select a keyframe first.');
    const r = C.equalHandles(sel); if (!r) return Boot.say(count() > 1 ? 'These keyframes have no handles to match. Press Smooth first.' : 'This keyframe has no second handle to match. Select another keyframe too.');
    write(r, 'Equal handles', null);
  };
  $('align').onclick = () => {
    cv.focus(); if (busy || settling || drag) return;
    const r = C.alignTangents(selection()); if (!r) return Boot.say('Select two keyframes next to each other on the same curve.');
    write(r, 'Align tangents', null);
  };
  $('break').onclick = () => {
    cv.focus(); if (busy || settling || drag) return;
    const sel = selection(); if (!sel.size) return Boot.say('Select a keyframe first.');
    const joined = C.broken(sel), r = joined ? C.joinTangents(sel) : C.breakTangents(sel); if (!r) return Boot.say('This keyframe does not have a handle on both sides.');
    Boot.say(joined ? 'Joined: the two handles move together again.' : 'Broken: the two handles now move on their own. Click again to join them.'); write(r, joined ? 'Join tangents' : 'Break tangents', null);
  };
  // Tidying up, on every curve in the graph
  function tidy(find, label, none, done) {
    cv.focus(); if (busy || settling || drag) return; if (!shown.length) return Boot.say('Select the layers or parameters to tidy up first.');
    const out = new Map(); let n = 0;
    shown.forEach(c => { if (out.has(c.uid) || !c.prop.keys.length) return; const all = curves.filter(x => x.uid === c.uid), gone = find(all.length ? all : [c]); if (!gone.length) return; out.set(c.uid, C.withoutKeys(c.prop, gone)); n += gone.length; });
    if (!n) return Boot.say(none); Boot.say(done(n)); remember(out); write(out, label, new Map());
  }
  $('unused').onclick = () => tidy(l => C.unusedKeys(l, S.fd), 'Delete unused keyframes', 'No unused keyframes in the graph.', n => n === 1 ? 'Deleted 1 unused keyframe. The curves stay the same.' : 'Deleted ' + n + ' unused keyframes. The curves stay the same.');
  $('single').onclick = () => tidy(l => l[0].prop.keys.length === 1 ? [0] : [], 'Delete single keyframes', 'No parameter in the graph has only one keyframe.', n => n === 1 ? '1 parameter had only one keyframe. It is gone, the value stays.' : n + ' parameters had only one keyframe. Those are gone, the values stay.');
  $('toFrames').onclick = () => {
    cv.focus(); if (busy || settling || drag) return; const sel = selection(); if (!sel.size) return Boot.say('Select the keyframes to put on whole frames first.');
    const r = C.toFrames(sel, S.fd, S.start), left = r.stuck ? r.stuck + (r.stuck === 1 ? ' keyframe stays' : ' keyframes stay') + ' between frames: no free frame there.' : '';
    if (!r.moved) return Boot.say(left || 'These keyframes are already on whole frames.'); if (left) Boot.say(left);
    write(r.keys, 'Keyframes to frames', new Map([...sel].map(([c, ks]) => { const m = r.to.get(c.uid); return [c.id, ks.map(k => { const t = c.prop.keys[k].t; return m.has(t) ? m.get(t) : t; })]; })));
  };
  $('toTime').onclick = () => {
    cv.focus(); if (busy || settling || drag) return; const sel = selection(); if (!sel.size) return Boot.say('Select the keyframes to bring to the CTI first.');
    const r = C.alignTo(sel, S.t); if (!r) return Boot.say('These keyframes are already at the CTI.'); write(r, 'Align to CTI', timesAfter(r));
  };
  $('middle').onclick = () => {
    cv.focus(); if (busy || settling || drag) return;
    const r = C.middle(selection(), S.fd, S.start); if (!r) return Boot.say('Select two keyframes next to each other to add one between them, or a keyframe that has others on both sides.');
    if (!r.keys.size) return Boot.say('There is no room for a keyframe in between.');
    Boot.say(''); if (r.added) byList = false; write(r.keys, r.added ? 'Add middle keyframe' : 'Fit handles', r.added ? timesAfter(r.keys) : null);
  };
  // ---------- presets ----------
  // A click puts the curve on the selected keyframes; a right-click renames, replaces or deletes the preset. The first ones are there to start with and can go as well.
  const ez = (m, i) => ({ type: 'B', m, i }), two = (o, i) => [{ p: 0, q: 0, i: null, o }, { p: 1, q: 1, i, o: null }], third = 100 / 3;
  const STARTERS = [{ name: 'Soft', keys: two(ez(0, third), ez(0, third)) }, { name: 'Strong', keys: two(ez(0, 80), ez(0, 80)) }, { name: 'Slow start', keys: two(ez(0, 75), ez(1.6, 20)) }, { name: 'Slow end', keys: two(ez(1.6, 20), ez(0, 75)) },
    { name: 'Overshoot', keys: [{ p: 0, q: 0, i: null, o: ez(0, 40) }, { p: .6, q: 1.1, i: ez(0, 60), o: ez(0, 40) }, { p: 1, q: 1, i: ez(0, 60), o: null }] },
    { name: 'Bounce', keys: [{ p: 0, q: 0, i: null, o: ez(0, third) }, { p: .4, q: 1, i: ez(5, third), o: ez(-2.5, third) }, { p: .6, q: .75, i: ez(0, third), o: ez(0, third) }, { p: .8, q: 1, i: ez(2.5, third), o: ez(-1.25, third) }, { p: .9, q: .9375, i: ez(0, third), o: ez(0, third) }, { p: 1, q: 1, i: ez(1.25, third), o: null }] }];
  let shelf = null;
  try { shelf = Boot.presets.load(); } catch (e) { Boot.note('PRESETS ' + e.message); }
  if (!shelf) { try { shelf = JSON.parse(localStorage.presets || 'null'); } catch (e) { /* start again */ } }
  shelf = Array.isArray(shelf) ? shelf.filter(C.goodPreset) : STARTERS.slice();
  function keepShelf() { localStorage.presets = JSON.stringify(shelf); try { Boot.presets.save(shelf); } catch (e) { Boot.note('PRESETS ' + e.message); Boot.say('The presets could not be written to your home folder. They are only kept inside the panel.', true); } shelfUI(); }
  function drawing(x) { // the curve in a box of 46 by 30, as high as it needs
    const K = x.keys, at = []; for (let n = 1; n < K.length; n++) {
      const a = K[n - 1], b = K[n], T = b.p - a.p; if (a.o.type === 'H') { at.push([a.p, a.q], [b.p, a.q], [b.p, b.q]); continue; }
      const m = (b.q - a.q) / T, h = e => e.type === 'B' ? [T * e.i / 100, T * e.i / 100 * e.m] : [T / 3, T / 3 * m], o = h(a.o), i = h(b.i);
      for (let u = 0; u <= 1.0001; u += .05) { const z = 1 - u, f = (p0, p1, p2, p3) => z * z * z * p0 + 3 * z * z * u * p1 + 3 * z * u * u * p2 + u * u * u * p3; at.push([f(a.p, a.p + o[0], b.p - i[0], b.p), f(a.q, a.q + o[1], b.q - i[1], b.q)]); }
    }
    const lo = Math.min(...at.map(p => p[1])), hi = Math.max(...at.map(p => p[1])), X = p => (3 + p * 40).toFixed(1), Y = q => (27 - (q - lo) / (hi - lo || 1) * 24).toFixed(1);
    return '<svg viewBox="0 0 46 30" aria-hidden="true"><path d="M' + at.map(p => X(p[0]) + ' ' + Y(p[1])).join('L') + '"/>' + K.map(k => '<circle cx="' + X(k.p) + '" cy="' + Y(k.q) + '" r="1.8"/>').join('') + '</svg>';
  }
  function shelfUI() {
    const box = $('shelf'); box.textContent = '';
    shelf.forEach((x, n) => { const b = document.createElement('button'), t = document.createElement('span'); b.dataset.n = n; b.innerHTML = drawing(x); t.textContent = x.name; b.append(t); b.title = brief(x.name + '. Click to apply, right-click for more.'); b.onclick = () => { cv.focus(); ready(() => usePreset(x)); }; box.append(b); });
  }
  function usePreset(x) {
    if (busy || settling || drag) return; const sel = selection(); if (!sel.size) return Boot.say('Select a keyframe first.');
    const r = C.applyPreset(x, sel, S.fd, S.start);
    if (!r.done) return Boot.say(r.blocked ? 'There is a keyframe in between that is not selected. Select it too, or take two neighbours.' : r.short ? 'These keyframes are too close together for this preset.' : r.timing ? (selection().size && [...sel.keys()].some(c => c.kind === 's') ? 'Separate X and Y first: joined Position cannot go back and forth.' : 'This preset needs a parameter with numbers.') : 'A preset needs a curve with at least two keyframes, and the selected ones next to each other.');
    Boot.say(r.clipped ? 'Some values went past what After Effects allows, so they stop at the limit.' : r.blocked || r.short || r.timing ? 'Some of the selected curves were left alone: this preset does not fit there.' : ''); write(r.keys, 'Preset ' + x.name, x.keys.length > 2 ? new Map([...picked, ...r.picked]) : null);
  }
  function shapeNow() { const r = C.presetFrom(selection()); if (r && r.keys) return r.keys; Boot.say(!r ? 'Select two or more keyframes of one curve first.' : r.gap ? 'There is a keyframe in between that is not selected. Select it too.' : 'The first and the last keyframe need different values.'); return null; }
  $('savePreset').onclick = () => { cv.focus(); ready(() => {
    const keys = shapeNow(); if (!keys) return; let n = 1; while (shelf.some(x => x.name === 'Preset ' + n)) n++; shelf.push({ name: 'Preset ' + n, keys }); keepShelf(); Boot.say(''); namePreset(shelf.length - 1);
  }); };
  function namePreset(n) { // typed right on the tile
    const x = shelf[n], tile = $('shelf').children[n], t = tile.querySelector('span'), i = document.createElement('input'), r = t.getBoundingClientRect(), b = tile.getBoundingClientRect(); let open = true; tile.scrollIntoView({ block: 'nearest' });
    i.id = 'presetName'; i.type = 'text'; i.spellcheck = false; i.maxLength = 40; i.value = x.name; i.setAttribute('aria-label', 'Preset name'); const at = tile.getBoundingClientRect(); i.style.cssText = 'position:fixed;z-index:21;height:20px;font-size:11px;padding:0 3px;width:' + Math.max(90, b.width) + 'px;left:' + Math.min(at.left, innerWidth - 100) + 'px;top:' + (r.top + at.top - b.top - 3) + 'px';
    const end = keep => { if (!open) return; open = false; const name = i.value.trim(); i.remove(); if (keep && name && name !== x.name) { x.name = name; keepShelf(); } };
    i.onkeydown = e => { e.stopPropagation(); if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); end(e.key === 'Enter'); cv.focus(); } }; i.onblur = () => end(true); document.body.append(i); i.focus(); i.select();
  }
  $('shelf').addEventListener('contextmenu', e => {
    e.preventDefault(); closeMenu(); const tile = e.target.closest('button'); if (!tile) return; const n = +tile.dataset.n, x = shelf[n], m = $('menu'), h = document.createElement('h4'), col = document.createElement('div'); h.textContent = x.name; m.textContent = '';
    const add = (text, go) => { const b = document.createElement('button'); b.textContent = text; b.onclick = () => go(b); col.append(b); };
    add('Rename', () => { closeMenu(); namePreset(n); });
    add('Update from selection', () => { closeMenu(); cv.focus(); const keys = shapeNow(); if (keys) { x.keys = keys; keepShelf(); Boot.say(x.name + ' updated.'); } });
    add('Delete', b => { if (!b.classList.contains('warn')) { b.classList.add('warn'); b.textContent = 'Click again to delete'; return; } closeMenu(); cv.focus(); shelf.splice(shelf.indexOf(x), 1); keepShelf(); });
    m.append(h, col); tile.classList.add('menu'); m.hidden = false; m.style.left = Math.max(4, Math.min(e.clientX + 2, innerWidth - m.offsetWidth - 6)) + 'px'; m.style.top = Math.max(4, Math.min(e.clientY + 2, innerHeight - m.offsetHeight - 6)) + 'px';
  });
  shelfUI();
  const viewNow = () => !opt.relative ? 'absolute' : opt.stacked ? 'stacked' : opt.positive ? 'positive' : 'relative';
  const evenly = () => !!opt.prop || viewNow() === 'positive'; // proportional; always in Relative plus, and the button keeps its own setting for the other views
  function toggles() { $('flat').classList.toggle('on', !!opt.flat); ['prop', 'autozoom', 'side', 'pasteRel', 'transform', 'snap', 'free'].forEach(k => $(k).classList.toggle('on', k === 'prop' ? evenly() : !!opt[k])); ['absolute', 'stacked'].forEach(k => $(k).classList.toggle('on', k === viewNow())); $('relative').classList.toggle('on', ['relative', 'positive'].includes(viewNow())); $('relative').classList.toggle('plus', opt.kind === 'positive'); $('lock').classList.toggle('on', lock); $('live').classList.toggle('on', !!opt.live); $('retime').classList.toggle('on', retiming); $('zoomWork').classList.toggle('on', inOut()); $('byParam').classList.toggle('on', opt.colour === 'param'); $('byKind').classList.toggle('on', opt.colour === 'kind'); $('byLayer').classList.toggle('on', opt.colour === 'layer'); $('right').hidden = !opt.side; document.querySelector('.split[data-for=right]').hidden = !opt.side; }
  ['prop', 'autozoom', 'side', 'pasteRel', 'transform', 'snap', 'free'].forEach(k => { $(k).onclick = () => { if (k === 'prop' && viewNow() === 'positive') { Boot.say('Relative plus always moves proportionally.'); return cv.focus(); } opt[k] = !opt[k]; save(); toggles(); size(); if (k === 'autozoom') goHome(); cv.focus(); }; });
  [['byParam', 'param'], ['byKind', 'kind'], ['byLayer', 'layer']].forEach(([id, how]) => { $(id).onclick = () => { opt.colour = opt.colour === how ? '' : how; save(); toggles(); if (S && S.comp) { colourCurves(); layersUI(); dirty = true; } cv.focus(); }; });
  // One of the views is always on; clicking the active one goes back to Absolute. Relative + is a second kind of Relative, chosen by holding that button.
  function show(to) { opt.relative = to !== 'absolute'; opt.positive = to === 'positive'; opt.stacked = to === 'stacked'; save(); toggles(); ownView = false; fitHome(); size(); cv.focus(); }
  ['absolute', 'stacked'].forEach(id => { $(id).onclick = () => show(viewNow() === id ? 'absolute' : id); });
  if (!['relative', 'positive'].includes(opt.kind)) opt.kind = opt.positive ? 'positive' : 'relative';
  holdMenu($('relative'), 'Relative view', [['relative', 'Relative', 'Every curve at the same height'], ['positive', 'Relative +', 'Curves going down are shown rising. Only the view changes.']], () => opt.kind, () => show(viewNow() === opt.kind ? 'absolute' : opt.kind), way => { opt.kind = way; show(way); });
  $('retime').onclick = () => { cv.focus(); if (!busy && !settling) setRetime(!retiming); };
  $('lock').onclick = () => {
    cv.focus(); if (!S || !S.comp) return;
    if (!lock && !pins.size) { pins = new Set(focus.size ? focus : ids().map(id => 'L' + id)); if (!pins.size) return Boot.say('Select a layer first, or pin something with the pin on the right of its name.'); lent = true; }
    lock = !lock; if (lock && opt.live) { opt.live = false; save(); } if (!lock && lent) { pins = new Set(); lent = false; } toggles();
    if (!lock && focus.size) { const rows = [...focus], on = [...new Set(rows.map(id => layerOf(id)))]; return void choose(on, { rows, whole: [], far: [] }); } // the ones clicked while it was on stay
    focus = new Set(); if (lock) read(ids()); else read(null);
  };
  $('live').onclick = () => {
    cv.focus(); opt.live = !opt.live; save(); if (opt.live) { lock = false; if (lent) { pins = new Set(); lent = false; } } focus = new Set(); picked = new Map(); livePick = null; blank = null; theirs = null; timeline = ''; toggles(); if (S && S.comp) read(null);
  };
  // The speed and strength of the animation after deleting, undo and redo. There were sliders and a switch for it once: what was chosen with them still counts.
  { const t = opt.tune = Object.assign({ race: 50, fade: 300, glow: 50, lines: 5 }, opt.tune); if (t.on === false) opt.motion = false; delete t.on;
    const use = () => { RACE = t.race; FADING = t.fade; GLOW = t.glow / 100; COPIES = t.lines; }; use();
    window.addEventListener('tune', e => { if (e.detail.motion !== undefined) opt.motion = e.detail.motion; else Object.assign(t, e.detail); use(); save(); dirty = true; }); } // only sent by the tests
  $('margin').value = opt.margin; $('margin').onchange = () => { opt.margin = C.clamp(+$('margin').value || 0, 0, 40); $('margin').value = opt.margin; save(); fitHome(); };
  document.querySelectorAll('.split').forEach(s => s.addEventListener('mousedown', e => {
    e.preventDefault(); const el = $(s.dataset.for), x = e.clientX, w = el.offsetWidth, q = s.dataset.for === 'left' ? 1 : -1;
    const mv = m => { el.style.width = C.clamp(w + q * (m.clientX - x), 110, 500) + 'px'; size(); }, up = () => { removeEventListener('mousemove', mv); removeEventListener('mouseup', up); };
    addEventListener('mousemove', mv); addEventListener('mouseup', up);
  }));
  // The numbers of the left handle, the keyframe and the right handle: side by side above the graph when there is room, otherwise below each other on the right
  function placeFields() {
    const f = $('fields'), row = opt.side && $('mid').clientWidth >= 620, home = row ? $('strip') : $('right'); if (f.parentNode === home) return;
    const a = document.activeElement, back = f.contains(a) && a; home.insertBefore(f, home.firstChild); if (back) back.focus();
  }
  function size() { placeFields(); W = Math.max(AXIS + 1, $('graph').clientWidth - AXIS); H = Math.max(RULER + 1, $('graph').clientHeight - BASE); dirty = true; }
  addEventListener('resize', size);
  function refresh() {
    $('empty').textContent = !S || !S.comp ? 'Open a composition in After Effects.' : !ids().length && !shown.length ? opt.live ? 'Nothing is selected in After Effects.' : 'Select a layer to see its curves.' : blanked() ? 'Nothing is selected in the list.' : !shown.length && curves.length ? 'No parameter in the selected layers matches the filter.' : !shown.length ? 'These layers have no keyframes to graph.' : '';
    fieldsUI(); dirty = true;
  }

  toggles(); size(); loop();
  Host.start().then(() => read(null)).then(() => { setInterval(tick, 250); Host.link(heard); Boot.note('Started'); })
    .catch(e => { Boot.note('START ' + e.message); $('empty').textContent = e.message; });
})();
