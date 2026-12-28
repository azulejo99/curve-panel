// Runs inside After Effects (ExtendScript, ES3). The only file that touches the project.
$.global.CurvePanel = (function () {
    var lastComp = null;

    function str(s) {
        s = String(s);
        var out = '"', i, c, h;
        for (i = 0; i < s.length; i++) {
            c = s.charCodeAt(i);
            if (c === 34 || c === 92) { out += "\\" + s.charAt(i); }
            else if (c < 32 || c > 126) { h = c.toString(16); while (h.length < 4) { h = "0" + h; } out += "\\u" + h; }
            else { out += s.charAt(i); }
        }
        return out + '"';
    }
    function ser(x) {
        var a = [], i, k;
        if (x === null || x === undefined) { return "null"; }
        if (typeof x === "number") { return isFinite(x) ? String(x) : "null"; }
        if (typeof x === "boolean") { return x ? "true" : "false"; }
        if (typeof x === "string") { return str(x); }
        if (x instanceof Array) {
            for (i = 0; i < x.length; i++) { a.push(ser(x[i])); }
            return "[" + a.join(",") + "]";
        }
        for (k in x) { if (x.hasOwnProperty(k)) { a.push(str(k) + ":" + ser(x[k])); } }
        return "{" + a.join(",") + "}";
    }
    function guard(fn) {
        return function (arg) {
            try { return ser({ ok: true, data: fn(arg) }); }
            catch (e) { return ser({ ok: false, error: String(e.message || e), line: e.line || 0 }); }
        };
    }

    function getComp() {
        var it = app.project ? app.project.activeItem : null;
        if (it && it instanceof CompItem) { lastComp = it; return it; }
        try { if (lastComp && lastComp.numLayers >= 0) { return lastComp; } } catch (e) { lastComp = null; }
        return null;
    }
    function revision() {
        var r = app.project.revision;
        return r === undefined ? null : r;
    }
    function layerById(comp, id) {
        for (var i = 1; i <= comp.numLayers; i++) { if (comp.layer(i).id === id) { return comp.layer(i); } }
        return null;
    }
    function selectedIds(comp) {
        var s = comp.selectedLayers, out = [];
        for (var i = 0; i < s.length; i++) { out.push(s[i].id); }
        return out;
    }

    function typeToCode(t) {
        if (t === KeyframeInterpolationType.HOLD) { return "H"; }
        if (t === KeyframeInterpolationType.BEZIER) { return "B"; }
        return "L";
    }
    function codeToType(c) {
        if (c === "H") { return KeyframeInterpolationType.HOLD; }
        if (c === "B") { return KeyframeInterpolationType.BEZIER; }
        return KeyframeInterpolationType.LINEAR;
    }
    function arr(v) { return v instanceof Array ? v.slice(0) : [v]; }
    function eases(list) {
        var o = [];
        for (var i = 0; i < list.length; i++) { o.push([list[i].speed, list[i].influence]); }
        return o;
    }
    function kindOf(p) {
        var v = p.propertyValueType;
        if (v === PropertyValueType.OneD || v === PropertyValueType.TwoD || v === PropertyValueType.ThreeD) { return "n"; }
        if (v === PropertyValueType.TwoD_SPATIAL || v === PropertyValueType.ThreeD_SPATIAL) { return "s"; }
        if (v === PropertyValueType.NO_VALUE || v === PropertyValueType.CUSTOM_VALUE) { return "x"; }
        return "t";
    }
    // Position exists twice in After Effects: joined, and split into X/Y/Z. Only one is in use.
    function inactive(p) {
        try {
            if (p.isSeparationLeader && p.dimensionsSeparated) { return true; }
            if (p.isSeparationFollower && !p.separationLeader.dimensionsSeparated) { return true; }
        } catch (e) {}
        return false;
    }
    // Masks, paths and colours: After Effects gives their speed in units of its own. The panel counts in keyframe steps
    // per second instead, so the exchange rate is measured from how far the property has really travelled at some moment.
    function numbers(v) {
        var o = [], g, i;
        if (v && v.vertices) {
            g = [v.vertices, v.inTangents, v.outTangents];
            for (i = 0; i < g.length; i++) { for (var j = 0; j < g[i].length; j++) { o.push(g[i][j][0], g[i][j][1]); } }
            return o;
        }
        return arr(v);
    }
    function travelled(p, k, t) { // 0 at key k, 1 at key k + 1; null when it cannot be told
        var a = numbers(p.keyValue(k)), b = numbers(p.keyValue(k + 1)), v = numbers(p.valueAtTime(t, true)), i, up = 0, all = 0;
        if (a.length !== b.length || v.length !== a.length) { return null; }
        for (i = 0; i < a.length; i++) { up += (v[i] - a[i]) * (b[i] - a[i]); all += (b[i] - a[i]) * (b[i] - a[i]); }
        return all > 1e-12 ? up / all : null;
    }
    function isB(t) { return t === KeyframeInterpolationType.BEZIER; }
    // After Effects speed units per keyframe step, read from the easing already there. Changes nothing.
    function unitNow(p, k) {
        var a = p.keyOutTemporalEase(k)[0], b = p.keyInTemporalEase(k + 1)[0], ab = isB(p.keyOutInterpolationType(k)), bb = isB(p.keyInInterpolationType(k + 1));
        var t0 = p.keyTime(k), dt = p.keyTime(k + 1) - t0, io = ab ? a.influence / 100 : 1 / 6, ii = bb ? b.influence / 100 : 1 / 6;
        var so = ab ? a.speed : 0, si = bb ? b.speed : 0, best = null, u, w1, w2, c, i, x, rest;
        if (!so && !si) { return null; }
        for (i = 0; i < 2; i++) {
            u = i ? 0.75 : 0.25; w1 = 3 * (1 - u) * (1 - u) * u; w2 = 3 * (1 - u) * u * u;
            c = dt * (w1 * io * so - w2 * ii * si);
            if (!best || Math.abs(c) > Math.abs(best.c)) { best = { u: u, w1: w1, w2: w2, c: c }; }
        }
        x = travelled(p, k, t0 + dt * (best.w1 * io + best.w2 * (1 - ii) + best.u * best.u * best.u));
        if (x === null) { return null; }
        rest = best.w2 + best.u * best.u * best.u + (ab ? 0 : best.w1 * io) - (bb ? 0 : best.w2 * ii);
        c = best.c / (x - rest);
        return isFinite(c) && c > 0 ? c : null;
    }
    // The same, for a stretch that has no speed yet: try one, look, and put everything back
    function unitTry(p, k) {
        var a = snapshot(p, k, "t"), b = snapshot(p, k + 1, "t"), B = KeyframeInterpolationType.BEZIER, dt = p.keyTime(k + 1) - p.keyTime(k), sp = 1, unit = null, i, x, third = 100 / 3;
        a.auto = p.keyTemporalAutoBezier(k); b.auto = p.keyTemporalAutoBezier(k + 1);
        try {
            for (i = 0; i < 8; i++) {
                applyEase(p, k, B, B, [new KeyframeEase(0, third)], [new KeyframeEase(sp, third)]);
                applyEase(p, k + 1, B, B, [new KeyframeEase(0, third)], [new KeyframeEase(0, third)]);
                x = travelled(p, k, p.keyTime(k) + dt / 3);
                if (x === null) { break; }
                x -= 7 / 27; // where it would be with no speed at all
                if (x < 0.001) { sp *= 100; continue; }
                x = 4 / 27 * sp * dt / x;
                if (unit !== null && Math.abs(x / unit - 1) < 0.001) { unit = x; break; }
                unit = x; sp = unit / dt; // look again at an ordinary speed, for precision
            }
        } finally {
            applyEase(p, k, a.it, a.ot, a.ei, a.eo); applyEase(p, k + 1, b.it, b.ot, b.ei, b.eo);
            try { if (a.auto) { p.setTemporalAutoBezierAtKey(k, true); } if (b.auto) { p.setTemporalAutoBezierAtKey(k + 1, true); } } catch (e) {}
        }
        return unit !== null && isFinite(unit) && unit > 0 ? unit : null;
    }
    function toSteps(p, keys) { // speeds as read, in After Effects units, become keyframe steps per second
        var k, u, a, b;
        for (k = 0; k < keys.length; k++) {
            a = keys[k]; b = keys[k + 1];
            if (!k) { a.ei[0][0] = 0; }
            if (!b) { a.eo[0][0] = 0; break; }
            if (a.ot !== "B") { a.eo[0][0] = 0; }
            if (b.it !== "B") { b.ei[0][0] = 0; }
            if (!a.eo[0][0] && !b.ei[0][0]) { continue; }
            u = null; try { u = a.ot === "H" ? null : unitNow(p, k + 1); } catch (e) {}
            if (u === null) { u = Math.max(a.eo[0][0], b.ei[0][0]) * (b.t - a.t); } // cannot be told: show the average speed
            a.eo[0][0] /= u; b.ei[0][0] /= u;
        }
    }
    // Turns the panel's speeds into After Effects ones for every listed key, once all keys are in place
    function fromSteps(p, list) {
        var units = {}, k, i, n = p.numKeys;
        function rate(k) {
            if (units[k] === undefined) {
                units[k] = null; try { units[k] = unitTry(p, k); } catch (e) { calib.push("error " + e.message); }
                calib.push(units[k] === null ? "none" : units[k].toPrecision(6));
                if (units[k] === null) { angles = false; }
            }
            return units[k] || 0;
        }
        for (i = 0; i < list.length; i++) {
            k = list[i].k;
            if (list[i].it === "B" && list[i].ei[0][0] && k > 1) { list[i].ei = [[list[i].ei[0][0] * rate(k - 1), list[i].ei[0][1]]]; }
            if (list[i].ot === "B" && list[i].eo[0][0] && k < n) { list[i].eo = [[list[i].eo[0][0] * rate(k), list[i].eo[0][1]]]; }
        }
    }
    var calib = [], angles = true;
    function labelOf(p, path) {
        var g = p.parentProperty;
        return g && g.matchName !== "ADBE Transform Group" && path.length > 1 ? g.name + " > " + p.name : p.name;
    }
    // Just enough to know what a property will be called; only the ones that may split into X, Y and Z need their keyframes
    function brief(p, path, layer) {
        var kind = kindOf(p);
        return kind === "n" && p.propertyValueType !== PropertyValueType.OneD ? readProp(p, path, layer) : { label: labelOf(p, path), kind: kind, dims: 1, chain: [[p.matchName, p.name]] };
    }
    // What the number of a parameter stands for: "deg", "pct", "px", "db", "s"; for those without a number "path", "colour" or "text"
    var UNITS = { "ADBE Rotate X": "deg", "ADBE Rotate Y": "deg", "ADBE Rotate Z": "deg", "ADBE Orientation": "deg", "ADBE Opacity": "pct", "ADBE Scale": "pct", "ADBE Position": "px", "ADBE Position_0": "px", "ADBE Position_1": "px", "ADBE Position_2": "px", "ADBE Anchor Point": "px" };
    function unitOf(p) {
        var v = p.propertyValueType, u = "";
        if (v === PropertyValueType.SHAPE) { return "path"; }
        if (v === PropertyValueType.COLOR) { return "colour"; }
        if (v === PropertyValueType.TEXT_DOCUMENT) { return "text"; }
        if (UNITS.hasOwnProperty(p.matchName)) { return UNITS[p.matchName]; }
        try { u = String(p.unitsText || "").toLowerCase(); } catch (e) {}
        return /deg|grad|\u00b0/.test(u) ? "deg" : /percent|por ?cent|pourcent|prozent|%/.test(u) ? "pct" : /pixel|p\u00edxe/.test(u) ? "px" : /^db|decib/.test(u) ? "db" : /^sec|^seg/.test(u) ? "s" : "";
    }
    function readProp(p, path, layer) {
        var kind = kindOf(p), keys = [], k, o, lo = null, hi = null, lead = false, dims = 1, label = p.name;
        for (k = 1; k <= p.numKeys; k++) {
            o = { t: p.keyTime(k), it: typeToCode(p.keyInInterpolationType(k)), ot: typeToCode(p.keyOutInterpolationType(k)) };
            if (kind === "n" || kind === "s") {
                o.v = arr(p.keyValue(k));
                o.ei = eases(p.keyInTemporalEase(k));
                o.eo = eases(p.keyOutTemporalEase(k));
                dims = o.v.length;
            }
            if (kind === "t") { // masks and colours can ease; text can only hold
                try { if (p.isInterpolationTypeValid(KeyframeInterpolationType.BEZIER)) { o.ei = eases(p.keyInTemporalEase(k)); o.eo = eases(p.keyOutTemporalEase(k)); } } catch (e0) { delete o.ei; delete o.eo; }
            }
            if (kind === "s") { o.si = arr(p.keyInSpatialTangent(k)); o.so = arr(p.keyOutSpatialTangent(k)); }
            keys.push(o);
        }
        if (kind === "t" && keys.length && keys[0].ei && keys[keys.length - 1].ei) { toSteps(p, keys); }
        try { if (p.hasMin) { lo = p.minValue; } } catch (e1) {}
        try { if (p.hasMax) { hi = p.maxValue; } } catch (e2) {}
        try { lead = !!p.isSeparationLeader; } catch (e3) {}
        if (p.matchName === "ADBE Scale" && !layer.threeDLayer) { dims = Math.min(dims, 2); }
        label = labelOf(p, path);
        var chain = [], q = p;
        while (q && q.parentProperty) { chain.unshift([q.matchName, q.name]); q = q.parentProperty; }
        return { path: path, chain: chain, name: p.name, is3d: !!layer.threeDLayer, label: label, kind: kind, unit: unitOf(p), dims: dims, lo: lo, hi: hi, lead: lead, loop: loopOf(p), keys: keys };
    }
    // Loops before the first and after the last keyframe are small expressions of After Effects' own loop functions.
    // Gives [before, after] for one of those, null for any other expression, and ["", ""] without one.
    function loopOf(p) {
        var x = "", m, one = /^(loopIn|loopOut)\((?:"(\w+)")?\)$/, two = /^time<key\(1\)\.time\?loopIn\((?:"(\w+)")?\):loopOut\((?:"(\w+)")?\)$/;
        try { if (!p.canSetExpression || !p.expressionEnabled) { return ["", ""]; } x = String(p.expression); } catch (e) { return ["", ""]; }
        x = x.replace(/\/\/[^\r\n]*/g, "").replace(/\s+/g, "").replace(/'/g, "\"").replace(/;$/, "");
        if (!x) { return ["", ""]; }
        m = one.exec(x); if (m) { return m[1] === "loopIn" ? [m[2] || "cycle", ""] : ["", m[2] || "cycle"]; }
        m = two.exec(x); if (m) { return [m[1] || "cycle", m[2] || "cycle"]; }
        return null;
    }
    function rename(req) {
        var c = getComp(), L;
        if (!c || c.id !== req.comp) { throw new Error("The open composition changed. Please try again."); }
        L = layerById(c, req.layer);
        if (!L) { throw new Error("This layer no longer exists."); }
        app.beginUndoGroup("Curve Panel: Rename layer");
        try { L.name = req.name; } finally { app.endUndoGroup(); }
        return { name: L.name };
    }
    // req.before, req.after: a loop type, "" for none, null to leave that side as it is
    function loop(req) {
        var c = getComp(), i, p, now, a, b, x, was, on, bad, own = [], failed = [], list = [];
        if (!c || c.id !== req.comp) { throw new Error("The open composition changed. Please try again."); }
        for (i = 0; i < req.ops.length; i++) { list.push(findProp(c, req.ops[i])); }
        app.beginUndoGroup("Curve Panel: Loop");
        try {
            for (i = 0; i < list.length; i++) {
                p = list[i]; now = loopOf(p);
                if (!now) { own.push(p.name); continue; }
                a = req.before === null ? now[0] : req.before; b = req.after === null ? now[1] : req.after;
                x = !a && !b ? "" : "// Curve Panel loop\n" + (a && b ? "time < key(1).time ? loopIn(\"" + a + "\") : loopOut(\"" + b + "\")" : a ? "loopIn(\"" + a + "\")" : "loopOut(\"" + b + "\")");
                was = ""; on = false; bad = false;
                try { was = p.expression; on = p.expressionEnabled; p.expression = x; if (x) { p.expressionEnabled = true; bad = !!p.expressionError; } } catch (e) { bad = true; }
                if (bad) { failed.push(p.name); try { p.expression = was; if (was) { p.expressionEnabled = on; } } catch (e2) { } }
            }
        } finally { app.endUndoGroup(); }
        return { own: own, failed: failed };
    }
    // how: false reads everything, true stops at the first animated property, "names" is brief
    function walk(g, path, layer, out, how) {
        var anyOnly = how === true;
        for (var i = 1; i <= g.numProperties; i++) {
            var p = g.property(i), here;
            if (!p) { continue; }
            here = path.concat([i]);
            if (p.propertyType === PropertyType.PROPERTY) {
                if (p.numKeys > 0 && p.matchName !== "ADBE Marker" && !inactive(p)) {
                    out.push(anyOnly ? 1 : how ? brief(p, here, layer) : readProp(p, here, layer));
                    if (anyOnly) { return; }
                }
            } else {
                walk(p, here, layer, out, how);
                if (anyOnly && out.length) { return; }
            }
        }
    }

    function workArea(c) { return [c.workAreaStart, c.workAreaStart + c.workAreaDuration]; }
    // The in and out points of the timeline (the work area). The order keeps every step in between inside the composition.
    function setWork(req) {
        var c = getComp(), len = req.b - req.a;
        if (!c || c.id !== req.comp) { throw new Error("The open composition changed. Please try again."); }
        app.beginUndoGroup("Curve Panel: Set in and out");
        try {
            if (req.a <= c.workAreaStart) { c.workAreaStart = req.a; c.workAreaDuration = len; }
            else { c.workAreaDuration = len; c.workAreaStart = req.a; }
        } finally { app.endUndoGroup(); }
        return workArea(c);
    }
    // What is selected in the timeline: [layer id, path, 1 for a parameter or 0 for a group, numbers of its selected keyframes]
    function chosen(c) {
        var out = [], s, i, j, p, q, path, keys, sk;
        try { s = c.selectedProperties; } catch (e0) { return out; }
        for (i = 0; s && i < s.length && i < 300; i++) {
            try {
                p = s[i]; q = p; path = []; keys = [];
                while (q.parentProperty) { path.unshift(q.propertyIndex); q = q.parentProperty; }
                if (p.propertyType === PropertyType.PROPERTY) { sk = p.selectedKeys; for (j = 0; sk && j < sk.length; j++) { keys.push(sk[j]); } }
                out.push([q.id, path.join("."), p.propertyType === PropertyType.PROPERTY ? 1 : 0, keys]);
            } catch (e1) { continue; }
        }
        return out;
    }
    function poll() {
        var c = getComp();
        if (!c) { return { comp: 0 }; }
        return { comp: c.id, t: c.time, rev: revision(), sel: selectedIds(c), n: c.numLayers, work: workArea(c), props: chosen(c) };
    }
    // req.ids: layers to read; null means whatever is selected in After Effects. req.also: pinned layers, read as well. out.live: the first ones only
    function read(req) {
        var c = getComp(), i, L, ids, out, props, live, proj;
        if (!c) { return { comp: 0 }; }
        ids = (req.ids || selectedIds(c)).slice(0); live = ids.length;
        for (i = 0; req.also && i < req.also.length; i++) { if (!has(ids, req.also[i])) { ids.push(req.also[i]); } }
        try { proj = app.project.file ? String(app.project.file.fsName) : ""; } catch (e0) { proj = ""; }
        out = { live: [], proj: proj, comp: c.id, name: c.name, fd: c.frameDuration, dur: c.duration, start: c.displayStartTime,
                t: c.time, rev: revision(), sel: selectedIds(c), n: c.numLayers, work: workArea(c), layers: [], data: [] };
        for (i = 1; i <= c.numLayers; i++) { L = c.layer(i); out.layers.push({ id: L.id, i: i, name: L.name, locked: L.locked, label: L.label }); }
        for (i = 0; i < ids.length; i++) {
            L = layerById(c, ids[i]);
            if (L) { props = []; walk(L, [], L, props, false); out.data.push({ id: ids[i], props: props }); if (i < live) { out.live.push(ids[i]); } }
        }
        return out;
    }
    function scan(req) {
        var c = getComp(), out = [], i, L, f;
        if (!c) { return out; }
        for (i = 0; i < req.ids.length; i++) {
            L = layerById(c, req.ids[i]); f = [];
            if (L) { walk(L, [], L, f, true); }
            out.push(f.length > 0);
        }
        return out;
    }
    function names(req) { // the animated properties of each layer, for the filter
        var c = getComp(), out = [], i, L, f;
        if (!c) { return out; }
        for (i = 0; i < req.ids.length; i++) { L = layerById(c, req.ids[i]); f = []; if (L) { walk(L, [], L, f, "names"); } out.push(f); }
        return out;
    }
    function setTime(req) { var c = getComp(); if (c && Math.abs(c.time - req.t) > 0.000001) { c.time = req.t; } return true; }
    // 16 and 2035 are After Effects' own menu command numbers for Undo and Redo
    function history(req) { var before = revision(); app.executeCommand(req.redo ? 2035 : 16); return { before: before, after: revision() }; }
    function select(req) {
        var c = getComp(), want = {}, i, L;
        if (!c) { return false; }
        for (i = 0; i < req.ids.length; i++) { want[req.ids[i]] = true; }
        for (i = 1; i <= c.numLayers; i++) { L = c.layer(i); if (L.selected !== !!want[L.id]) { L.selected = !!want[L.id]; } }
        return selectedIds(c);
    }

    function findProp(c, op) {
        var L = layerById(c, op.layer), p = L, i;
        if (!L) { throw new Error("That layer no longer exists."); }
        if (L.locked) { throw new Error("Layer \"" + L.name + "\" is locked in After Effects."); }
        for (i = 0; i < op.path.length; i++) { p = p ? p.property(op.path[i]) : null; }
        if (!p || p.name !== op.name || (op.n !== undefined && p.numKeys !== op.n)) {
            throw new Error("The animation changed in After Effects. Reloaded, please try again." +
                " [" + (p ? "name " + (p.name === op.name ? "same" : "different") + ", keys " + p.numKeys : "property gone") + ", expected keys " + op.n + "]");
        }
        return p;
    }
    function snapshot(p, k, kind) {
        var s = { value: p.keyValue(k), it: p.keyInInterpolationType(k), ot: p.keyOutInterpolationType(k), ei: null, eo: null };
        try { s.ei = p.keyInTemporalEase(k); s.eo = p.keyOutTemporalEase(k); } catch (e0) { if (kind !== "t") { throw e0; } }
        try { s.label = p.keyLabel(k); } catch (e) {}
        if (kind === "s") {
            s.sc = p.keySpatialContinuous(k); s.sa = p.keySpatialAutoBezier(k); s.rov = p.keyRoving(k);
            s.si = p.keyInSpatialTangent(k); s.so = p.keyOutSpatialTangent(k);
        }
        return s;
    }
    function toEase(list) {
        var o = [];
        for (var i = 0; i < list.length; i++) { o.push(new KeyframeEase(list[i][0], Math.max(0.1, Math.min(100, list[i][1])))); }
        return o;
    }
    function applyEase(p, k, it, ot, ei, eo) {
        var B = KeyframeInterpolationType.BEZIER, same = true, i;
        if (it === B || ot === B) {
            p.setInterpolationTypeAtKey(k, B, B);
            try { p.setTemporalAutoBezierAtKey(k, false); p.setTemporalContinuousAtKey(k, false); } catch (e) {}
            p.setTemporalEaseAtKey(k, ei, eo);
        }
        if (it !== B || ot !== B) { p.setInterpolationTypeAtKey(k, it, ot); }
        else {
            for (i = 0; i < ei.length; i++) { if (Math.abs(ei[i].speed - eo[i].speed) > 0.000001) { same = false; } }
            if (same) { try { p.setTemporalContinuousAtKey(k, true); } catch (e2) {} }
        }
    }
    function dressKey(p, kind, s) { // everything but the value: tangents, easing, label
        var d = s.set, k = p.nearestKeyIndex(s.t);
        if (kind === "s") {
            if (d && d.si) { s.si = d.si; s.so = d.so; if (d.fresh) { s.sa = false; s.sc = true; s.rov = false; } }
            p.setSpatialAutoBezierAtKey(k, false); p.setSpatialContinuousAtKey(k, false);
            p.setSpatialTangentsAtKey(k, s.si, s.so);
            if (s.sc) { p.setSpatialContinuousAtKey(k, true); }
            if (s.sa) { p.setSpatialAutoBezierAtKey(k, true); }
        }
        if (d) { applyEase(p, k, codeToType(d.it), codeToType(d.ot), toEase(d.ei), toEase(d.eo)); }
        else { try { applyEase(p, k, s.it, s.ot, s.ei, s.eo); } catch (e4) { if (kind !== "t") { throw e4; } } } // text only knows hold
        if (s.label !== undefined) { try { p.setLabelAtKey(k, s.label); } catch (e) {} }
    }
    function applyOp(c, op) {
        var p = findProp(c, op), kind = kindOf(p), sets = {}, moved = [], stay = [], kill = [], i, k, s, d;
        for (i = 0; i < op.set.length; i++) { sets[op.set[i].k] = op.set[i]; }
        for (i = 0; i < op.move.length; i++) {
            k = op.move[i].k;
            s = snapshot(p, k, kind); s.t = op.move[i].t; s.set = sets[k];
            delete sets[k];
            moved.push(s); kill.push(k);
        }
        for (i = 0; i < op.add.length; i++) { s = snapshot(p, op.add[i].k, kind); s.t = op.add[i].t; s.set = op.add[i].set; moved.push(s); }
        for (i = 0; i < op.del.length; i++) { kill.push(op.del[i]); delete sets[op.del[i]]; }
        for (k in sets) { if (sets.hasOwnProperty(k)) { stay.push({ t: p.keyTime(Number(k)), set: sets[k] }); } }

        kill.sort(function (a, b) { return b - a; });
        for (i = 0; i < kill.length; i++) { p.removeKey(kill[i]); }

        for (i = 0; i < moved.length; i++) {
            s = moved[i]; d = s.set;
            p.setValueAtTime(s.t, d && d.v ? (d.v.length > 1 ? d.v : d.v[0]) : s.value);
        }
        for (i = 0; i < stay.length; i++) {
            d = stay[i].set;
            if (d.v) { p.setValueAtKey(p.nearestKeyIndex(stay[i].t), d.v.length > 1 ? d.v : d.v[0]); }
        }
        if (kind === "t") {
            var eased = [];
            for (i = 0; i < moved.length; i++) { if (moved[i].set) { moved[i].set.k = p.nearestKeyIndex(moved[i].t); eased.push(moved[i].set); } }
            for (i = 0; i < stay.length; i++) { stay[i].set.k = p.nearestKeyIndex(stay[i].t); eased.push(stay[i].set); }
            fromSteps(p, eased);
        }
        for (i = 0; i < moved.length; i++) {
            dressKey(p, kind, moved[i]);
        }
        for (i = 0; i < stay.length; i++) {
            d = stay[i].set; k = p.nearestKeyIndex(stay[i].t);
            if (kind === "s" && d.si) {
                s = p.keySpatialContinuous(k);
                p.setSpatialAutoBezierAtKey(k, false); p.setSpatialContinuousAtKey(k, false); p.setSpatialTangentsAtKey(k, d.si, d.so);
                if (s) { p.setSpatialContinuousAtKey(k, true); }
            }
            applyEase(p, k, codeToType(d.it), codeToType(d.ot), toEase(d.ei), toEase(d.eo));
        }
        // Roving must come last: roving keys cannot be first or last
        for (i = 0; i < moved.length; i++) { if (moved[i].rov) { try { p.setRovingAtKey(p.nearestKeyIndex(moved[i].t), true); } catch (e3) {} } }
    }
    /* Showing a drag in the viewport while it is going on. A new position goes right on top of the last one: in one step the keyframes are put back by hand and changed
       again. When the drag ends those steps are undone and the final edit takes their place, so there is one step to undo. One Undo takes about 28 ms in After Effects and
       a new position about 10, so there are never more than STEPS of them. With all in use, the last ones make room: mostly one, every second time two, every fourth
       three and so on. That way what shows up for an instant is nearly always where the keyframe was a moment ago, never where the drag began.
       What the properties look like is compared around each Undo: when it is not exactly that step, it is put back and the live view ends. */
    var STEPS = 8, lively = null; // { old: per property the keyframes at the start and how it looked after each step, n: steps, turn, rev }
    function look(c, o) {
        var out = [], k, p = findProp(c, { layer: o.layer, path: o.path, name: o.name }), kind = kindOf(p), e; out.push("#" + p.numKeys);
        for (k = 1; k <= p.numKeys; k++) {
            out.push(p.keyTime(k).toFixed(4)); if (kind !== "t") { out.push(rounded(arr(p.keyValue(k)))); }
            try { e = p.keyInTemporalEase(k)[0]; out.push(e.speed.toFixed(3) + "/" + e.influence.toFixed(3)); e = p.keyOutTemporalEase(k)[0]; out.push(e.speed.toFixed(3) + "/" + e.influence.toFixed(3)); } catch (x) {}
        }
        return out.join(" ");
    }
    function looks(c, old) { var i, o = []; for (i = 0; i < old.length; i++) { o.push(look(c, old[i])); } return o; }
    function looksLike(old, now, step) { var i; for (i = 0; i < old.length; i++) { if (old[i].seen[step] !== now[i]) { return false; } } return true; }
    function rounded(v) { var i, o = []; for (i = 0; i < v.length; i++) { o.push(v[i].toFixed(4)); } return o.join(","); }
    function takeBack(c, to) { // to: the step to go back to, 0 is the start
        var l = lively, j, now; if (!l) { return true; } lively = null;
        if (!looksLike(l.old, looks(c, l.old), l.n)) { return false; }
        while (l.n > (to || 0)) {
            app.executeCommand(16); now = looks(c, l.old);
            for (j = l.n - 1; j >= 0 && !looksLike(l.old, now, j); j--) {}
            if (j < 0) { app.executeCommand(2035); return false; }
            l.n = j;
        }
        if (to) { for (j = 0; j < l.old.length; j++) { l.old[j].seen.length = l.n + 1; } lively = l; }
        return true;
    }
    // A property in the drag: every keyframe as it was at the start
    function remember(c, op, steps) {
        var p = findProp(c, op), kind = kindOf(p), keys = [], k, s, o = { layer: op.layer, path: op.path, name: op.name, kind: kind, keys: keys, seen: [] }, now;
        for (k = 1; k <= p.numKeys; k++) { s = snapshot(p, k, kind); s.t = p.keyTime(k); s.touched = false; keys.push(s); }
        now = look(c, o); for (k = 0; k <= steps; k++) { o.seen.push(now); } // it joins later sometimes, and has not changed until now
        return o;
    }
    function touch(o, op) {
        var j, n, names = ["set", "move", "del"], x;
        for (n = 0; n < names.length; n++) { for (j = 0; j < op[names[n]].length; j++) { x = op[names[n]][j]; o.keys[(x.k === undefined ? x : x.k) - 1].touched = true; } }
    }
    function keyAt(p, t) { var k = p.numKeys ? p.nearestKeyIndex(t) : 0; return k && Math.abs(p.keyTime(k) - t) < 0.0001 ? k : 0; }
    function putBack(c, old) {
        var i, j, k, p, o, redo, found;
        for (i = 0; i < old.length; i++) {
            o = old[i]; p = findProp(c, { layer: o.layer, path: o.path, name: o.name }); redo = [];
            for (j = 0; j < o.keys.length; j++) { if (o.keys[j].touched || !keyAt(p, o.keys[j].t)) { redo.push(o.keys[j]); } }
            for (j = 0; j < redo.length; j++) { p.setValueAtTime(redo[j].t, redo[j].value); }
            for (k = p.numKeys; k >= 1; k--) {
                found = false; for (j = 0; j < o.keys.length; j++) { if (Math.abs(o.keys[j].t - p.keyTime(k)) < 0.0001) { found = true; break; } }
                if (!found) { p.removeKey(k); }
            }
            for (j = 0; j < redo.length; j++) { redo[j].set = undefined; dressKey(p, o.kind, redo[j]); }
            for (j = 0; j < redo.length; j++) { if (redo[j].rov) { try { p.setRovingAtKey(p.nearestKeyIndex(redo[j].t), true); } catch (e) {} } }
        }
    }
    function live(req) {
        var c = getComp(), i, j, l, now, joins = [], o;
        if (!c || c.id !== req.comp) { throw new Error("The open composition changed. Please try again."); }
        l = lively; if (!req.ops.length) { return takeBack(c) ? { on: false, n: 0, after: revision() } : { lost: true }; }
        if (l && (l.rev === null || revision() !== l.rev) && !looksLike(l.old, looks(c, l.old), l.n)) { lively = null; return { lost: true }; }
        if (l && l.n >= STEPS) { for (i = 1, j = ++l.turn; j % 2 === 0 && i < STEPS - 1; j /= 2) { i++; } if (!takeBack(c, STEPS - i)) { return { lost: true }; } }
        if (!l) { l = { old: [], n: 0, turn: 0 }; }
        for (i = 0; i < req.ops.length; i++) {
            o = null; for (j = 0; j < l.old.length; j++) { if (l.old[j].layer === req.ops[i].layer && String(l.old[j].path) === String(req.ops[i].path)) { o = l.old[j]; } }
            if (!o) { o = remember(c, req.ops[i], l.n); l.old.push(o); }
            joins.push(o);
        }
        calib = []; angles = true; lively = null; app.beginUndoGroup("Curve Panel: " + req.label);
        try {
            if (l.n) { putBack(c, l.old); }
            for (i = 0; i < req.ops.length; i++) { touch(joins[i], req.ops[i]); applyOp(c, req.ops[i]); }
        } finally { app.endUndoGroup(); }
        now = looks(c, l.old); l.n++; for (i = 0; i < l.old.length; i++) { l.old[i].seen.push(now[i]); }
        l.rev = revision(); lively = l;
        return { on: true, n: l.n, after: l.rev };
    }
    function apply(req) {
        var c = getComp(), i, before = revision();
        if (!c || c.id !== req.comp) { throw new Error("The open composition changed. Please try again."); }
        if (req.live && !takeBack(c)) { throw new Error("After Effects changed something else during the drag, so the last position shown was kept."); }
        lively = null;
        for (i = 0; i < req.ops.length; i++) { findProp(c, req.ops[i]); } // check everything before changing anything
        calib = []; angles = true;
        app.beginUndoGroup("Curve Panel: " + req.label);
        try { for (i = 0; i < req.ops.length; i++) { applyOp(c, req.ops[i]); } }
        finally { app.endUndoGroup(); }
        return { before: before, after: revision(), calib: calib.join(", "), angles: angles };
    }
    // Finds the same property on another layer. Effects can sit in any order and may be renamed.
    function findMatch(L, chain) {
        var g = L, i, j, c, exact, only, many;
        for (i = 0; i < chain.length; i++) {
            exact = null; only = null; many = false;
            for (j = 1; j <= g.numProperties; j++) {
                c = g.property(j);
                if (!c || c.matchName !== chain[i][0]) { continue; }
                if (c.name === chain[i][1] && !exact) { exact = c; }
                if (only) { many = true; }
                only = c;
            }
            g = exact || (many || / Control$/.test(chain[i][0]) ? null : only);
            if (!g) { return null; }
        }
        return g.propertyType === PropertyType.PROPERTY && !inactive(g) && g.canVaryOverTime ? g : null;
    }
    function fitRange(p, v) {
        try { if (p.hasMin) { v = Math.max(p.minValue, v); } if (p.hasMax) { v = Math.min(p.maxValue, v); } } catch (e) {}
        return v;
    }
    // Gives a new keyframe the easing the copied one had. dims: the dimensions it is for; the others keep theirs
    function dress(p, k, look, dims) {
        var a = p.keyInTemporalEase(k), b = p.keyOutTemporalEase(k), i = [], o = [], d, all = a.length === look.ei.length, T = { L: KeyframeInterpolationType.LINEAR, B: KeyframeInterpolationType.BEZIER, H: KeyframeInterpolationType.HOLD };
        if (!all) { return; }
        for (d = 0; d < a.length; d++) {
            if (dims && a.length > 1 && !has(dims, d)) { i.push(a[d]); o.push(b[d]); continue; }
            i.push(new KeyframeEase(look.ei[d][0], Math.max(0.1, Math.min(100, look.ei[d][1])))); o.push(new KeyframeEase(look.eo[d][0], Math.max(0.1, Math.min(100, look.eo[d][1]))));
        }
        p.setTemporalEaseAtKey(k, i, o); p.setInterpolationTypeAtKey(k, T[look.it] || T.L, T[look.ot] || T.L);
    }
    function pasteItem(p, item, t0, relative) {
        var now = arr(p.valueAtTime(t0, true)), first = item.keys[0].v, plan = [], i, d, k, cur, src, L = KeyframeInterpolationType.LINEAR, times = [];
        for (i = 0; i < item.keys.length; i++) { // work everything out first: new keys would change what valueAtTime returns
            src = item.keys[i]; cur = arr(p.valueAtTime(t0 + src.dt, true));
            for (d = 0; d < cur.length; d++) {
                if (d >= src.v.length || (item.dims && !has(item.dims, d))) { continue; }
                cur[d] = fitRange(p, src.v[d] + (relative ? now[d] - first[d] : 0));
            }
            plan.push(cur);
        }
        for (i = 0; i < plan.length; i++) { p.setValueAtTime(t0 + item.keys[i].dt, plan[i].length > 1 ? plan[i] : plan[i][0]); }
        for (i = 0; i < plan.length; i++) {
            k = p.nearestKeyIndex(t0 + item.keys[i].dt); src = item.keys[i];
            p.setInterpolationTypeAtKey(k, L, L);
            if (src.si && kindOf(p) === "s" && src.si.length === plan[i].length) {
                p.setSpatialAutoBezierAtKey(k, false); p.setSpatialContinuousAtKey(k, false); p.setSpatialTangentsAtKey(k, src.si, src.so);
            }
            if (src.look) { dress(p, k, src.look, item.dims); }
            times.push(p.keyTime(k));
        }
        return times;
    }
    function has(list, x) { for (var i = 0; i < list.length; i++) { if (list[i] === x) { return true; } } return false; }
    function paste(req) {
        var c = getComp(), i, j, L, p, made = [], missed = [];
        if (!c || c.id !== req.comp) { throw new Error("The open composition changed. Please try again."); }
        app.beginUndoGroup("Curve Panel: " + (req.label || "Paste values"));
        try {
            for (i = 0; i < req.targets.length; i++) {
                L = layerById(c, req.targets[i].layer);
                if (!L) { continue; }
                if (L.locked) { missed.push(L.name + " (locked)"); continue; }
                for (j = 0; j < req.targets[i].items.length; j++) {
                    p = findMatch(L, req.targets[i].items[j].chain);
                    if (p) { made.push({ layer: L.id, dims: req.targets[i].items[j].dims, path: pathOf(p), times: pasteItem(p, req.targets[i].items[j], req.t, req.relative) }); }
                    else { missed.push(L.name + ": " + req.targets[i].items[j].chain[req.targets[i].items[j].chain.length - 1][1]); }
                }
            }
        } finally { app.endUndoGroup(); }
        return { made: made, missed: missed };
    }
    function pathOf(p) { var out = []; while (p && p.parentProperty) { out.unshift(p.propertyIndex); p = p.parentProperty; } return out; }
    function separate(req) {
        var c = getComp(), i, j, d, p, f, k, list, key;
        if (!c || c.id !== req.comp) { throw new Error("The open composition changed. Please try again."); }
        for (i = 0; i < req.ops.length; i++) { findProp(c, req.ops[i]); }
        app.beginUndoGroup("Curve Panel: Separate dimensions");
        try {
            for (i = 0; i < req.ops.length; i++) {
                p = findProp(c, req.ops[i]); p.dimensionsSeparated = true;
                for (d = 0; d < req.ops[i].dims.length; d++) { // give X, Y (and Z) the easing the joined Position had
                    f = p.getSeparationFollower(d); list = req.ops[i].dims[d];
                    for (j = 0; j < list.length; j++) { f.setValueAtTime(list[j].t, list[j].v); }
                    for (j = 0; j < list.length; j++) {
                        key = list[j]; k = f.nearestKeyIndex(key.t);
                        applyEase(f, k, codeToType(key.it), codeToType(key.ot), toEase(key.ei), toEase(key.eo));
                    }
                }
            }
        }
        finally { app.endUndoGroup(); }
        return true;
    }
    function info() { return { version: app.version, os: $.os, revision: app.project.revision !== undefined }; }

    return { poll: guard(poll), read: guard(read), scan: guard(scan), names: guard(names), setTime: guard(setTime), history: guard(history), select: guard(select),
             apply: guard(apply), live: guard(live), paste: guard(paste), separate: guard(separate), loop: guard(loop), rename: guard(rename), setWork: guard(setWork), info: guard(info) };
}());
"loaded";
