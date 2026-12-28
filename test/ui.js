const { chromium } = require('playwright'), http = require('http'), fs = require('fs'), p = require('path'), A = require('assert');
(async () => {
  const root = p.join(__dirname, '../panel'), mime = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html' };
  const srv = http.createServer((q, r) => { const f = p.join(root, q.url === '/' ? 'index.html' : q.url.split('?')[0]); if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'content-type': mime[p.extname(f)] || 'text/plain' }); r.end(fs.readFileSync(f)); }).listen(0);
  const b = await chromium.launch(), pg = await b.newPage({ viewport: { width: 1100, height: 460 }, deviceScaleFactor: 2 }), errs = [];
  pg.on('pageerror', e => errs.push(e.message)); pg.on('console', m => { if (m.type() === 'error' && !/favicon|404/.test(m.text())) errs.push(m.text()); });
  pg.setDefaultTimeout(3000); await pg.addInitScript({ path: p.join(__dirname, 'mock-ae.js') }); await pg.addInitScript(() => { localStorage.opt = '{"live":false,"instant":true}'; }); await pg.goto('http://localhost:' + srv.address().port + '/'); await pg.waitForTimeout(500);
  const prop = (l, i) => pg.evaluate(([l, i]) => comp.L[l].kids[0].kids[i].k.map(k => ({ t: +k.t.toFixed(4), v: k.v, it: k.it, ot: k.ot, ei: k.ei.map(e => [e.speed, e.influence]), eo: k.eo.map(e => [e.speed, e.influence]) })), [l, i]);
  const undo = () => pg.evaluate(() => undo.slice()), wait = () => pg.waitForTimeout(120), ok = m => console.log('ok', m);
  const out = process.argv[2], shot = n => out && pg.screenshot({ path: p.join(out, n + '.png') });
  A.equal(await pg.locator('.pr:not(.far)').count(), 4); ok('layer list shows 4 animated properties');
  // clicking a property selects all its keyframes; clicking one narrows; double-click edits only that one
  { const n = () => pg.textContent('#note'), row = t => pg.locator('.pr:not(.far)', { hasText: t }), b0 = await pg.locator('#cv').boundingBox().then(b => ({ ...b, width: b.width - 52, height: b.height - 20 })), px = f => b0.x + 52 + (b0.width - 52) * (.15 + .7 * f), py = f => b0.y + b0.height - (b0.height - 24) * (.15 + .7 * f);
    await row('Rotation').click(); await wait(); A.match(await n(), /^3 keyframes selected/); await row('Opacity').click({ modifiers: ['Control'] }); A.match(await n(), /^5 keyframes selected/); await row('Opacity').click({ modifiers: ['Control'] }); A.match(await n(), /^3 keyframes/);
    await wait(); await pg.mouse.click(px(.5), py(.5)); A.match(await n(), /^1 keyframe selected/); await row('Rotation').click(); A.match(await n(), /^Select keyframes/); await row('Rotation').click(); await wait(); A.match(await n(), /^3 keyframes/);
    await pg.waitForTimeout(500); await pg.mouse.dblclick(px(.5), py(.5)); await pg.fill('#pop', '45.0'); await pg.press('#pop', 'Escape'); A.match(await n(), /^1 keyframe selected/);
    await pg.waitForTimeout(500); await pg.keyboard.down('Shift'); await pg.mouse.click(px(1), py(1)); await pg.keyboard.up('Shift'); A.match(await n(), /^2 keyframes/); await pg.waitForTimeout(800); await pg.mouse.dblclick(px(1), py(1)); A.match(await n(), /^2 keyframes/); await pg.press('#pop', 'Escape');
    await row('Rotation').click(); await wait(); ok('clicking a property selects all its keyframes'); }
  // Focus Rotation, smooth the whole curve
  await pg.locator('.pr:not(.far)', { hasText: 'Rotation' }).click(); await pg.keyboard.press('e'); await wait();
  let r = await prop(0, 2); A.equal(r[0].eo[0][0], 0); A.equal(r[1].eo[0][0], 0); A.equal(r[1].ei[0][0], 0); A.deepEqual(await undo(), ['Curve Panel: Smooth']); ok('E smooths, one undo step');
  // Key positions from auto zoom: 15% margin inside graph area
  const box = await pg.locator('#cv').boundingBox().then(b => ({ ...b, width: b.width - 52, height: b.height - 20 })), gx = f => box.x + 52 + (box.width - 52) * f, gy = f => box.y + box.height - (box.height - 24) * f, m = f => .15 + .7 * f;
  await pg.mouse.click(gx(m(.5)), gy(m(.5))); A.equal(await pg.inputValue('#f_keyValue'), '45'); A.equal(await pg.inputValue('#f_keyTime'), '25'); ok('click selects key; 15% margin exact');
  // drag key by (5 frames, up)
  await pg.mouse.move(gx(m(.5)), gy(m(.5))); await pg.mouse.down(); await pg.mouse.move(gx(m(.6)), gy(m(.7)), { steps: 5 }); await pg.mouse.up(); await wait();
  r = await prop(0, 2); A.equal(r[1].t, 1.2); A.ok(Math.abs(r[1].v - 63) < .5, r[1].v); A.equal((await undo()).length, 2); ok('drag key moves time and value once');
  A.equal(await pg.inputValue('#f_keyTime'), '30'); ok('selection survives a move');
  // boxes
  await pg.fill('#f_rightTime', '10'); await pg.press('#f_rightTime', 'Enter'); await wait(); A.equal(await pg.inputValue('#f_rightTime'), '10'); r = await prop(0, 2); A.ok(Math.abs(r[1].eo[0][1] - 50) < 1e-6); ok('Right Time box');
  await pg.fill('#f_keyValue', '-=3'); await pg.press('#f_keyValue', 'Enter'); await wait(); r = await prop(0, 2); A.ok(Math.abs(r[1].v - 60) < .5); ok('-=3 takes away');
  await shot('rotation');
  // handles: Alt keeps length, Ctrl keeps angle, Shift breaks
  const hnd = () => pg.evaluate(() => { const k = comp.L[0].kids[0].kids[2].k[1]; return [k.ei[0].speed, k.ei[0].influence, k.eo[0].speed, k.eo[0].influence]; });
  const grab = async (mods, dx, dy) => { // locate the right handle from the drawn white dot by asking the maths
    await pg.keyboard.press('h'); await wait();
    const at = await pg.evaluate(() => { const ks = comp.L[0].kids[0].kids[2].k, k = ks[1], n = ks[2], C = Core, c = { dims: [0], kind: 'n' };
      const keys = ks.map(x => ({ t: x.t, v: [x.v], it: 'B', ot: 'B', ei: x.ei.map(e => [e.speed, e.influence]), eo: x.eo.map(e => [e.speed, e.influence]) })), w = C.view(c, keys);
      let a = 1e9, b = -1e9, lo = 1e9, hi = -1e9; const add = (t, v) => { a = Math.min(a, t); b = Math.max(b, t); lo = Math.min(lo, v); hi = Math.max(hi, v); };
      keys.forEach((q, i) => { add(q.t, q.v[0]); ['i', 'o'].forEach(s => { if (w.has(i, s)) { const o = w.offset(i, s); add(q.t + o.t, q.v[0] + o.v); } }); });
      const o = w.offset(1, 'o'); return [(k.t + o.t - a) / (b - a), (k.v + o.v - lo) / (hi - lo)]; });
    const x = gx(m(at[0])), y = gy(m(at[1])); for (const k of mods) await pg.keyboard.down(k);
    await pg.mouse.move(x, y); await pg.mouse.down(); await pg.mouse.move(x + dx, y + dy, { steps: 4 }); await pg.mouse.up(); for (const k of mods) await pg.keyboard.up(k); await wait();
  };
  const close = (a, b) => A.ok(Math.abs(a - b) < 1e-6, a + ' vs ' + b);
  let h0 = await hnd(); await grab(['Alt'], 20, -15); let h1 = await hnd(); close(h1[3], h0[3]); A.ok(h1[2] > h0[2]); close(h1[0], h1[2]); ok('Alt changes angle only');
  h0 = h1; await grab(['Control'], 25, 0); h1 = await hnd(); close(h1[2], h0[2]); A.ok(h1[3] > h0[3] && h1[1] > h0[1]); ok('Ctrl changes both lengths only');
  h0 = h1; await grab(['Control', 'Shift'], -30, 0); h1 = await hnd(); close(h1[1], h0[1]); close(h1[2], h0[2]); A.ok(h1[3] < h0[3]); ok('Ctrl+Shift changes one length');
  h0 = h1; await grab(['Alt', 'Shift'], 0, 40); h1 = await hnd(); close(h1[0], h0[0]); A.ok(h1[2] < h0[2]); ok('Alt+Shift breaks the angle');
  // two layers, mirrored end keys, relative view
  await pg.locator('.ly', { hasText: 'Título' }).click({ modifiers: ['Control'] }); await wait(); A.deepEqual(await pg.evaluate(() => comp.selectedLayers.length), 2); ok('panel selection reaches AE');
  await pg.click('#relative'); await wait(); await pg.keyboard.press('h');
  await pg.mouse.move(gx(.1), gy(.97)); await pg.mouse.down(); await pg.mouse.move(gx(.97), gy(.03), { steps: 4 }); await pg.mouse.up(); await pg.click('#smooth'); await wait(); await shot('relative');
  // scale written with all three dimensions
  const sc = await prop(0, 1); A.equal(sc[0].ei.length, 3); A.deepEqual(sc[1].v, [50, 50, 100]); ok('linked Scale keeps Z');
  // AE -> panel
  await pg.evaluate(() => { comp.time = 1; comp.L.forEach((l, i) => { l.selected = i === 1; }); }); await pg.waitForTimeout(500); A.equal(await pg.locator('.pr:not(.far)').count(), 1); ok('AE selection reaches panel');
  await pg.click('#lock'); await pg.evaluate(() => { comp.L.forEach((l, i) => { l.selected = i === 0; }); }); await pg.waitForTimeout(500); A.equal(await pg.locator('.pr:not(.far)').count(), 1); ok('lock holds'); await pg.click('#lock'); await wait();
  // ruler sets time
  await pg.mouse.click(gx(.6), box.y + 10); await wait(); A.ok(await pg.evaluate(() => comp.time > 1)); ok('ruler sets time');
  // animated only, dblclick box, delete, error path
  A.equal(await pg.locator('#animated').count(), 0); A.equal(await pg.locator('.ly').count(), 2); { const n = () => pg.locator('.ly').count(), was = await pg.evaluate(() => comp.L.map(l => l.selected)), pick = async i => { await pg.evaluate(i => comp.L.forEach((l, j) => { l.selected = j === i; }), i); await pg.waitForTimeout(700); };
    await pick(2); A.equal(await n(), 3, 'a selected layer is always there'); await pick(0); A.equal(await n(), 2);
    await pg.evaluate(() => { const q = comp.L[2].kids[0].kids[0]; window.kept = q.k; q.k = comp.L[0].kids[0].kids[2].k.map(k => Object.assign({}, k)); app.project.revision++; }); await pg.waitForTimeout(2000); A.equal(await n(), 3, 'it was animated in After Effects'); await pg.evaluate(() => { comp.L[2].kids[0].kids[0].k = window.kept; app.project.revision++; }); await pg.waitForTimeout(2000); A.equal(await n(), 2); await pg.evaluate(w => comp.L.forEach((l, j) => { l.selected = w[j]; }), was); await pg.waitForTimeout(700); } ok('animated only');
  await pg.click('#relative'); await pg.locator('.pr:not(.far)', { hasText: 'Opacity' }).click(); await wait();
  await pg.mouse.dblclick(gx(m(1)), gy(m(1))); await pg.fill('#pop', '250'); await pg.press('#pop', 'Enter'); await wait(); A.equal((await prop(0, 3))[1].v, 100);
  await pg.mouse.dblclick(gx(m(1)), gy(m(1))); await pg.fill('#pop', '80'); await pg.press('#pop', 'Enter'); await wait(); A.equal((await prop(0, 3))[1].v, 80); ok('double-click value, limited to 0-100');
  await pg.keyboard.press('Delete'); await wait(); A.equal((await prop(0, 3)).length, 1); ok('delete');
  // straight up on every property: values move, except joined Position, which explains itself
  for (const [name, i] of [['Rotation', 2], ['Scale', 1], ['Position', 0]]) {
    await pg.evaluate(i => { const p = comp.L[0].kids[0].kids[i], z = [[100, 100, 0], [300, 300, 0]], s = [[50, 50, 100], [90, 90, 100]]; while (p.numKeys) p.removeKey(1); [0, 1].forEach(t => p.setValueAtTime(t, i === 2 ? t * 90 : i === 1 ? s[t] : z[t])); }, i); await pg.waitForTimeout(400);
    const row = pg.locator('.pr:not(.far)', { hasText: name }); if (!/ on/.test(await row.getAttribute('class'))) await row.click(); await wait(); await pg.keyboard.press('Escape'); await pg.keyboard.press('h'); await wait();
    const a = await prop(0, i); await pg.mouse.move(gx(m(1)), gy(m(1))); await pg.mouse.down(); await pg.mouse.move(gx(m(1)), gy(m(.5)), { steps: 5 }); await pg.mouse.up(); await wait(); const b = await prop(0, i);
    A.equal(b[1].t, a[1].t); if (i) A.ok([b[1].v].flat()[0] < [a[1].v].flat()[0]); else { A.deepEqual(b, a); A.match(await pg.textContent('#msg'), /Separate X and Y/); await shot('message'); A.ok(await pg.evaluate(() => { const m = document.getElementById('msg'); return m.scrollWidth <= m.clientWidth; })); await pg.click('#msg'); A.equal(await pg.textContent('#msg'), ''); } ok('vertical drag: ' + name);
  }
  // two keyframes selected: dragging one handle mirrors on the other key
  await pg.evaluate(() => { const p = comp.L[0].kids[0].kids[2]; while (p.numKeys) p.removeKey(1); [[0, 0], [1, 90]].forEach(k => p.setValueAtTime(...k)); }); await pg.waitForTimeout(400);
  await pg.locator('.pr:not(.far)', { hasText: 'Rotation' }).click(); await pg.click('#smooth'); await wait(); await pg.keyboard.press('h');
  await pg.mouse.click(gx(m(0)), gy(m(0))); await pg.keyboard.down('Shift'); await pg.mouse.click(gx(m(1)), gy(m(1))); await pg.keyboard.up('Shift'); await wait();
  await pg.mouse.move(gx(m(1 / 3)), gy(m(0))); await pg.mouse.down(); await pg.mouse.move(gx(m(.7)), gy(m(0)), { steps: 5 }); await pg.mouse.up(); await wait(); r = await prop(0, 2);
  A.ok(Math.abs(r[0].eo[0][1] - 70) < 1); A.ok(Math.abs(r[1].ei[0][1] - r[0].eo[0][1]) < 1e-6); ok('dragging one handle mirrors on the other keyframe'); await shot('mirror'); await pg.keyboard.press('Escape'); await pg.locator('.pr:not(.far)', { hasText: 'Rotation' }).click(); await wait();
  // duplicate, split, copy and paste on a fresh rotation curve
  await pg.evaluate(() => { const p = comp.L[0].kids[0].kids[2]; while (p.numKeys) p.removeKey(1); [[0, 0], [1, 50], [2, 100]].forEach(k => p.setValueAtTime(...k)); comp.time = 0; }); await pg.waitForTimeout(500);
  await pg.locator('.pr:not(.far)', { hasText: 'Rotation' }).click(); await wait(); await pg.keyboard.press('Escape'); await pg.keyboard.press('h'); await wait(); let n0 = (await undo()).length;
  const dragKey = async (mod, f0, v0, f1) => { await pg.keyboard.down(mod); await pg.mouse.move(gx(m(f0)), gy(m(v0))); await pg.mouse.down(); await pg.mouse.move(gx(m(f1)), gy(m(v0)), { steps: 4 }); await pg.mouse.up(); await pg.keyboard.up(mod); await wait(); };
  await dragKey('Alt', .5, .5, .6); r = await prop(0, 2); A.deepEqual(r.map(k => k.t), [0, .8, 1.2, 2]); A.deepEqual(r.map(k => Math.round(k.v)), [0, 40, 60, 100]); A.equal((await undo()).length, n0 + 1); ok('Alt+drag splits in one undo step');
  await dragKey('Control', .4, .4, .35); r = await prop(0, 2); A.equal(r.length, 6); A.equal(r[1].v, r[2].v); A.ok(r[1].t < r[2].t); ok('Ctrl+drag duplicates every selected key: ' + r.map(k => k.t));
  await pg.keyboard.press('Escape'); await pg.mouse.click(gx(m(0)), gy(m(0))); await pg.keyboard.down('Shift'); await pg.mouse.click(gx(m(1)), gy(m(1))); await pg.keyboard.up('Shift'); await pg.keyboard.press('Control+c'); A.match(await pg.textContent('#msg'), /2 keyframes copied/);
  await pg.evaluate(() => comp.L.forEach((l, i) => { l.selected = i === 2; })); await pg.waitForTimeout(700); await pg.evaluate(() => { comp.time = 1; }); await pg.waitForTimeout(400);
  { const look = () => pg.locator('#pasteRel').evaluate(e => getComputedStyle(e).backgroundColor), off = await look(); await pg.click('#pasteRel'); await pg.mouse.move(600, 300); await pg.waitForTimeout(200); A.notEqual(await look(), off, 'lit while on'); if (process.argv[2]) await pg.screenshot({ path: require('path').join(process.argv[2], 'paste-rel.png') }); } await pg.click('#pasteV'); await wait(); r = await prop(2, 0); A.deepEqual(r.map(k => [k.t, k.v]), [[1, 5], [3, 105]]); A.equal(await pg.inputValue('#f_keyTime'), 'mixed'); ok('Paste relative creates matching keyframes at the playhead, selected');
  await pg.click('#pasteE'); await wait(); ok('Paste easing'); await shot('paste');
  await pg.evaluate(() => { comp.L[2].kids[0].kids.shift(); }); await pg.keyboard.press('Escape'); await pg.click('#pasteV'); await wait(); A.match(await pg.textContent('#msg'), /Skipped.*Rotation/); ok('missing property reported');
  await pg.locator('.ly', { hasText: 'Logo' }).click(); await wait(); await pg.locator('.pr:not(.far)', { hasText: 'Scale' }).click();
  await pg.evaluate(() => { comp.L[0].locked = true; }); await pg.click('#smooth'); await wait(); A.match(await pg.textContent('#msg'), /locked/); ok('locked layer explained');
  // undo and redo from the panel, pressed quickly, even if After Effects' change counter stays the same
  await pg.evaluate(() => { comp.L[0].locked = false; window.frozenRev = true; }); await pg.keyboard.press('Escape');
  const u0 = JSON.stringify(await prop(0, 1)); await pg.click('#linear'); await wait(); const u1 = JSON.stringify(await prop(0, 1)); await pg.click('#smooth'); await wait(); const u2 = JSON.stringify(await prop(0, 1)); A.notEqual(u1, u2);
  await pg.click('#step'); await pg.keyboard.press('Control+z'); await pg.keyboard.press('Control+z'); await pg.waitForTimeout(700); A.equal(JSON.stringify(await prop(0, 1)), u1);
  await pg.keyboard.press('Control+Shift+z'); await pg.waitForTimeout(450); A.equal(JSON.stringify(await prop(0, 1)), u2); await pg.keyboard.press('Control+z'); await pg.waitForTimeout(450); ok('Ctrl+Z and Ctrl+Shift+Z, fast and in order');
  // undo done inside After Effects is noticed too
  const pic = () => pg.evaluate(() => document.getElementById('cv').toDataURL()), p0 = await pic(); await pg.waitForTimeout(300); A.equal(await pic(), p0);
  await pg.evaluate(() => { app.executeCommand(2035); }); await pg.waitForTimeout(2200); A.equal(JSON.stringify(await prop(0, 1)), u2); A.notEqual(await pic(), p0); ok('undo or redo made in AE itself shows up in the panel'); await pg.evaluate(() => { window.frozenRev = false; });
  // After Effects reacting to the same Ctrl+Z, early or late, must still undo exactly one step
  const three = async () => { const out = [JSON.stringify(await prop(0, 1))]; for (const b of ['linear', 'step', 'smooth']) { await pg.click('#' + b); await pg.waitForTimeout(200); out.push(JSON.stringify(await prop(0, 1))); } return out; };
  await pg.evaluate(() => { window.native = null; addEventListener('keydown', e => { if (e.ctrlKey && e.keyCode === 90 && window.native !== null) setTimeout(() => app.executeCommand(16), window.native); }, true); });
  for (const delay of [0, 60, null]) { const st = await three(); await pg.evaluate(d => { window.native = d; }, delay);
    for (const want of [st[2], st[1]]) { await pg.keyboard.press('Control+z'); await pg.waitForTimeout(450); A.equal(JSON.stringify(await prop(0, 1)), want, 'native delay ' + delay); } await pg.evaluate(() => { window.native = null; }); }
  ok('one press, one undo, whoever handles it');
  { await pg.click('#smooth'); await pg.waitForTimeout(200); const st = await three(); for (let i = 0; i < 3; i++) A.notEqual(st[i], st[i + 1]); for (const w of [st[2], st[1], st[0]]) { await pg.click('#undo'); await pg.waitForTimeout(250); A.equal(JSON.stringify(await prop(0, 1)), w, 'undo button'); } await pg.click('#redo'); const was = Date.now(); await pg.waitForFunction(w => JSON.stringify(comp.L[0].kids[0].kids[1].k.map(k => k.ot)) === w, JSON.stringify(JSON.parse(st[1]).map(k => k.ot))); console.log('redo landed after', Date.now() - was, 'ms'); A.equal(JSON.stringify(await prop(0, 1)), st[1]); ok('Undo and Redo buttons'); }
  // the graph must follow undo even when the browser stops handing out frames, as it can in After Effects
  await pg.click('#smooth'); await pg.waitForTimeout(300); const curveA = await pic(); await pg.click('#linear'); await pg.waitForTimeout(300); const curveB = await pic(); A.notEqual(curveA, curveB);
  await pg.evaluate(() => { window.stall = true; }); await pg.waitForTimeout(50); await pg.keyboard.press('Control+z'); await pg.waitForTimeout(700); A.equal(await pic(), curveA); await pg.evaluate(() => release()); ok('graph redraws after undo while frames are frozen');
  // as recorded in the real After Effects: the first undo moves the keyboard to AE, later ones happen there, and the panel must follow
  { const shots = []; for (const b of ['smooth', 'linear', 'step', 'smooth']) { await pg.click('#' + b); await pg.waitForTimeout(250); shots.push(await pic()); }
    await pg.keyboard.press('Control+z'); await pg.waitForTimeout(400); A.equal(await pic(), shots[2]);
    await pg.evaluate(() => app.executeCommand(16)); await pg.waitForTimeout(500); A.equal(await pic(), shots[1]);
    await pg.evaluate(() => { Object.defineProperty(document, 'hidden', { get: () => true, configurable: true }); app.executeCommand(16); }); await pg.waitForTimeout(1500); A.equal(await pic(), shots[0]); await pg.evaluate(() => { delete document.hidden; }); }
  ok('graph follows undos made after the keyboard moved to After Effects');
  // Ctrl+click adds a keyframe on the curve; plain E smooths
  await pg.evaluate(() => { const p = comp.L[0].kids[0].kids[2]; while (p.numKeys) p.removeKey(1); [[0, 0], [2, 100]].forEach(k => p.setValueAtTime(...k)); }); await pg.waitForTimeout(500);
  await pg.locator('.pr:not(.far)', { hasText: 'Rotation' }).click(); await wait(); await pg.keyboard.press('e'); await pg.waitForTimeout(250); r = await prop(0, 2); A.equal(r[0].ot, 6001); await pg.keyboard.press('h'); n0 = (await undo()).length;
  await pg.keyboard.down('Control'); await pg.mouse.move(gx(m(.5)), gy(m(.5))); await wait(); A.equal(await pg.evaluate(() => document.getElementById('cv').style.cursor), 'copy'); await pg.mouse.down(); await pg.mouse.up(); await pg.waitForTimeout(250); r = await prop(0, 2); A.equal(r.length, 3); A.equal(r[1].t, 1); A.ok(Math.abs(r[1].v - 50) < 1e-6); A.equal(await pg.inputValue('#f_keyTime'), '25'); A.equal((await undo()).length, n0 + 1);
  await pg.mouse.move(gx(m(.5)), gy(m(.9))); await pg.mouse.down(); await pg.mouse.up(); await pg.keyboard.up('Control'); await wait(); A.equal((await prop(0, 2)).length, 3); ok('E smooths; Ctrl+click adds a keyframe on the curve only'); await pg.keyboard.press('Escape');
  // number boxes: drag to change, Alt fine, Shift coarse, one undo step, click still types
  await pg.mouse.click(gx(m(.5)), gy(m(.5))); await wait(); const fb = async (id, dx, dy, mod) => { const b = await pg.locator(id).boundingBox(), x = b.x + 30, y = b.y + 10; await pg.mouse.move(x, y); await pg.mouse.down(); if (mod) await pg.keyboard.down(mod); await pg.mouse.move(x + dx, y + dy, { steps: 6 }); await pg.mouse.up(); if (mod) await pg.keyboard.up(mod); await pg.waitForTimeout(250); return prop(0, 2); };
  const kv = async () => (await prop(0, 2))[1].v, v0 = await kv(); n0 = (await undo()).length;
  r = await fb('#f_keyValue', 20, 0); A.ok(Math.abs(r[1].v - v0 - 20) < 1e-6, r[1].v); A.equal((await undo()).length, n0 + 1);
  r = await fb('#f_keyValue', -50, 0, 'Alt'); A.ok(Math.abs(r[1].v - v0 - 15) < 1e-6, r[1].v); r = await fb('#f_keyValue', 12, 0, 'Shift'); A.ok(Math.abs(r[1].v - v0 - 135) < 1e-6, r[1].v);
  r = await fb('#f_keyTime', 25, 0); A.equal(r[1].t, 1.2); const rt = +(await pg.inputValue('#f_rightTime')); await fb('#f_rightTime', -10, 0); A.ok(Math.abs(+(await pg.inputValue('#f_rightTime')) - rt + 2) < .01);
  await pg.click('#f_keyValue'); A.equal(await pg.evaluate(() => document.activeElement.id), 'f_keyValue'); await pg.keyboard.type('50'); await pg.keyboard.press('Enter'); await wait(); A.equal(await kv(), 50);
  { const b = await pg.locator('#f_keyValue').boundingBox(); n0 = (await undo()).length; await pg.mouse.move(b.x + 9, b.y + 9); await pg.mouse.down(); await pg.mouse.move(b.x + 49, b.y + 9, { steps: 3 }); await pg.keyboard.press('Escape'); await pg.mouse.up(); await wait(); A.equal(await kv(), 50); A.equal((await undo()).length, n0); }
  await pg.keyboard.press('Escape'); ok('number boxes drag like Cinema 4D');
  // arrow keys in a box, one undo step for a run of presses
  await pg.mouse.click(gx(m(.6)), gy(m(.5))); await pg.waitForTimeout(100); if ((await pg.inputValue('#f_keyValue')) !== '50') { await pg.keyboard.press('h'); await wait(); const f = await pg.evaluate(() => { const k = comp.L[0].kids[0].kids[2].k; return [k[1].t / k[2].t, k[1].v / k[2].v]; }); await pg.mouse.click(gx(m(f[0])), gy(m(f[1]))); await wait(); }
  A.equal(await pg.inputValue('#f_keyValue'), '50'); n0 = (await undo()).length; await pg.click('#f_keyValue'); for (const k of ['ArrowUp', 'ArrowUp', 'Shift+ArrowUp', 'Alt+ArrowDown']) await pg.keyboard.press(k); A.equal(await pg.inputValue('#f_keyValue'), '61.9'); await pg.waitForTimeout(700);
  A.ok(Math.abs(await kv() - 61.9) < 1e-6); A.equal((await undo()).length, n0 + 1); A.equal(await pg.evaluate(() => document.activeElement.id), 'f_keyValue');
  await pg.keyboard.press('ArrowDown'); await pg.keyboard.press('Escape'); await pg.waitForTimeout(500); A.ok(Math.abs(await kv() - 61.9) < 1e-6);
  await pg.click('#f_keyTime'); await pg.keyboard.press('ArrowUp'); await pg.keyboard.press('Enter'); await pg.waitForTimeout(200); A.ok(Math.abs((await prop(0, 2))[1].t - 1.24) < 1e-6); ok('arrow keys in the boxes');
  // flipping
  await pg.keyboard.press('Escape'); if (!/ on/.test(await pg.locator('.pr:not(.far)', { hasText: 'Rotation' }).getAttribute('class'))) await pg.locator('.pr:not(.far)', { hasText: 'Rotation' }).click(); else { await pg.locator('.pr:not(.far)', { hasText: 'Rotation' }).click(); await pg.locator('.pr:not(.far)', { hasText: 'Rotation' }).click(); }
  await wait(); await pg.click('#flipT'); await pg.waitForTimeout(250); r = await prop(0, 2); A.deepEqual(r.map(k => k.v).map(Math.round), [100, 62, 0]); A.equal(r[1].t, .76); const hold = async (id, way, shotAs) => { const b = await pg.locator(id).boundingBox(); await pg.mouse.move(b.x + 9, b.y + 9); await pg.mouse.down(); await pg.waitForTimeout(400); if (shotAs) await shot(shotAs); const o = await pg.locator('#menu button[data-way=' + way + ']').boundingBox(); await pg.mouse.move(o.x + 30, o.y + 9); await pg.mouse.up(); await pg.waitForTimeout(300); A.ok(await pg.locator('#menu').isHidden()); }; await hold('#flipV', 'low', 'flip-menu'); r = await prop(0, 2); A.deepEqual(r.map(k => Math.round(k.v)), [-100, -62, 0]); A.match(await pg.textContent('#note'), /^3 keyframes/); { // let go on the button: the menu stays open; Escape closes it without flipping; a plain click uses the last way; time around the last keyframe
    const same = async () => JSON.stringify(await prop(0, 2)), was = await same(), b = await pg.locator('#flipV').boundingBox(); await pg.mouse.move(b.x + 9, b.y + 9); await pg.mouse.down(); await pg.waitForTimeout(400); await pg.mouse.up(); await pg.waitForTimeout(100); A.ok(await pg.locator('#menu').isVisible()); A.equal(await same(), was); await pg.keyboard.press('Escape'); A.ok(await pg.locator('#menu').isHidden()); A.equal(await same(), was); A.match(await pg.textContent('#note'), /^3 keyframes/);
    await pg.click('#flipV'); await pg.waitForTimeout(300); A.deepEqual((await prop(0, 2)).map(k => Math.round(k.v)), [-100, -138, -200]); await pg.click('#undo'); await pg.waitForTimeout(300); A.equal(await same(), was);
{ const b = await pg.locator('#flipT').boundingBox(), T = r.map(k => k.t), V = r.map(k => k.v); await pg.mouse.move(b.x + 9, b.y + 9); await pg.mouse.down(); await pg.waitForTimeout(450); A.ok(await pg.locator('#menu').isHidden(), 'no menu for time'); await pg.mouse.up(); await pg.waitForTimeout(300); const q = await prop(0, 2); q.forEach((k, i) => A.ok(Math.abs(k.t - (T[0] + T[2] - T[2 - i])) < 1e-6 && Math.abs(k.v - V[2 - i]) < 1e-6)); await pg.click('#undo'); await pg.waitForTimeout(300); A.equal(await same(), was); } }
  ok('flip time and flip values'); await shot('flip');
  // mask keyframes: in the graph, zoomable and movable
  await pg.evaluate(() => { const T = comp.L[0].kids[0], m = new T.kids[0].constructor('Mask Path', 'SHAPE', [[0, 1], [1, 2]]); m.parentProperty = T; T.kids.push(m); T.kids[2].setValueAtTime(0, -100); }); await pg.waitForTimeout(500);
  await pg.locator('.pr:not(.far)', { hasText: 'Mask Path' }).click(); await wait(); await pg.keyboard.press('Escape'); await pg.keyboard.press('h'); await wait();
  { const n = () => pg.textContent('#note'), [x0, y0, x1, y1] = [gx(m(0)), gy(m(0)), gx(m(1)), gy(m(1))]; await shot('mask');
    await pg.mouse.click(x1, y1); A.match(await n(), /^Mask, path, colour/); A.deepEqual(await pg.evaluate(() => { const u = document.getElementById('unit'); return [u.dataset.unit, u.title, !!u.querySelector('svg')]; }), ['path', 'Path', true]); await shot('unit-path'); await pg.keyboard.press('Escape'); A.match(await n(), /^Select/);
    await pg.mouse.move(x1, y1); await pg.evaluate(() => addEventListener('wheel', e => { window.wheelBy = e.deltaY; }, { capture: true, once: true })); await pg.mouse.wheel(0, 300); await pg.waitForTimeout(250); const z = Math.pow(1.0015, await pg.evaluate(() => window.wheelBy)); A.ok(z > 1.1); await shot('mask-zoom'); await pg.mouse.click(x1 + (x0 - x1) / z, y1 + (y0 - y1) / z); A.match(await n(), /^Mask, path, colour/); A.equal(await pg.inputValue('#f_keyTime'), '0');
    await pg.keyboard.press('Escape'); await pg.keyboard.press('h'); await wait(); await pg.mouse.move(x1, y1); }
  await pg.mouse.down(); await pg.mouse.move(gx(m(.48)), 440, { steps: 4 }); await pg.mouse.up(); await pg.waitForTimeout(250);
  A.deepEqual(await pg.evaluate(() => comp.L[0].kids[0].kids.find(p => p.name === 'Mask Path').k.map(k => [+k.t.toFixed(3), k.v])), [[0, 1], [.48, 2]].map((x, i) => i ? [x[0], 2] : x)); ok('mask keyframes zoom and move'); await pg.locator('.pr:not(.far)', { hasText: 'Mask Path' }).click(); await wait(); await shot('mask-all');
  // masks and colours ease with the same buttons; text is left alone
  { const mp = n => pg.evaluate(n => comp.L[0].kids[0].kids.find(p => p.name === n).k.map(k => [k.it, k.ot, k.ei[0].speed, k.v]), n), row = n => pg.locator('.pr:not(.far)', { hasText: n });
    await pg.evaluate(() => { const T = comp.L[0].kids[0]; [['Fill Color', 'COLOR', [[0, [1, 0, 0, 1]], [1, [0, 0, 1, 1]]]], ['Source Text', 'TEXT_DOCUMENT', [[0, 'a'], [1, 'b']]]].forEach(a => { const m = new T.kids[0].constructor(...a); if (a[1] === 'TEXT_DOCUMENT') m.k.forEach(k => { k.it = k.ot = 6002; }); m.parentProperty = T; T.kids.push(m); }); T.kids[2].setValueAtTime(0, -100); }); await pg.waitForTimeout(500);
    await pg.keyboard.press('Escape'); await row('Mask Path').click(); await row('Fill Color').click({ modifiers: ['Control'] }); await row('Source Text').click({ modifiers: ['Control'] }); await wait(); const u = (await undo()).length;
    await pg.click('#smooth'); await pg.waitForTimeout(300); for (const n of ['Mask Path', 'Fill Color']) A.deepEqual((await mp(n)).map(k => k.slice(0, 3)), [[6001, 6001, 0], [6001, 6001, 0]]); A.ok((await mp('Source Text')).every(k => k[1] === 6002)); A.equal((await undo()).length, u + 1); await shot('mask-ease');
    await pg.click('#step'); await pg.waitForTimeout(300); A.ok((await mp('Mask Path')).every(k => k[1] === 6002)); await pg.click('#linear'); await pg.waitForTimeout(300); A.ok((await mp('Mask Path')).every(k => k[0] === 6000 && k[1] === 6000)); A.deepEqual((await mp('Mask Path')).map(k => k[3]), [1, 2]);
    await pg.keyboard.press('Escape'); await row('Mask Path').click(); await row('Source Text').click(); await wait(); await pg.click('#smooth'); await wait(); A.match(await pg.textContent('#msg'), /Text keyframes/); await row('Source Text').click(); ok('masks and colours ease, text explained'); }
  // angled handles on masks, paths and colours: whatever unit After Effects uses, the motion must match the drawn curve
  { const row = n => pg.locator('.pr:not(.far)', { hasText: n }), read = n => pg.evaluate(n => { const p = comp.L[0].kids[0].kids.find(p => p.name === n), a = p.k[0], b = p.k[p.k.length - 1], num = v => v.vertices ? v.vertices[1][0] : v[2]; return { t1: b.t, speeds: p.k.map(k => [k.ei[0].speed, k.eo[0].speed]), at: [.1, .3, .5, .7, .9].map(q => (num(p.valueAtTime(a.t + q * (b.t - a.t))) - num(a.v)) / (num(b.v) - num(a.v))) }; }, n);
    await pg.evaluate(() => { const T = comp.L[0].kids[0], S = x => ({ vertices: [[0, 0], [x, 0], [x, x]], inTangents: [[0, 0], [0, 0], [0, 0]], outTangents: [[0, 0], [0, 0], [0, 0]] }), m = new T.kids[0].constructor('Path 1', 'SHAPE', [[0, S(10)], [1, S(50)]]); m.parentProperty = T; T.kids.push(m); T.kids[2].setValueAtTime(0, -100); }); await pg.waitForTimeout(500);
    const want = (s, i) => [.1, .3, .5, .7, .9].map(t => { const f = (p, u) => 3 * (1 - u) ** 2 * u * p[0] + 3 * (1 - u) * u * u * p[1] + u ** 3; let lo = 0, hi = 1; for (let q = 0; q < 60; q++) { const m = (lo + hi) / 2; f([i, 1 - i], m) < t ? lo = m : hi = m; } return f([s * i, 1 - s * i], lo); });
    for (const [n, unit] of [['Path 1', 731.25], ['Fill Color', .0375]]) {
      await pg.keyboard.press('Escape'); await row(n).click(); await wait(); await pg.click('#smooth'); await pg.waitForTimeout(300); await pg.keyboard.press('h'); await wait(); const u = (await undo()).length;
      await pg.mouse.move(gx(m(1 / 3)), gy(m(0))); await pg.mouse.down(); await pg.mouse.move(gx(m(1 / 3)), gy(m(.5)), { steps: 5 }); await pg.mouse.up(); await pg.waitForTimeout(300);
      const r = await read(n); A.ok(Math.abs(r.speeds[0][1] - 1.5 * unit) < .01 * unit, n + ' ' + JSON.stringify(r)); want(1.5, 1 / 3).forEach((w, j) => A.ok(Math.abs(w - r.at[j]) < .005, n + ' ' + w + ' ' + r.at[j])); A.equal((await undo()).length, u + 1);
      await pg.waitForTimeout(300); await pg.click('#copy');
      await pg.keyboard.press('h'); await wait(); await shot('angle-' + n[0]); }
    await pg.keyboard.press('Escape'); await row('Path 1').click(); await wait(); await pg.click('#linear'); await pg.waitForTimeout(300); await pg.click('#pasteE'); await pg.waitForTimeout(300); const p1 = await read('Path 1'); A.ok(Math.abs(p1.speeds[0][1] - 1.5 * 731.25) < 8, JSON.stringify(p1)); want(1.5, 1 / 3).forEach((w, j) => A.ok(Math.abs(w - p1.at[j]) < .005));
    await pg.evaluate(() => { const p = comp.L[0].kids[0].kids.find(p => p.name === 'Path 1'); p.k[1].v = { vertices: [[0, 0]], inTangents: [[0, 0]], outTangents: [[0, 0]] }; p.setValueAtKey(1, p.k[0].v); }); await pg.waitForTimeout(500); await pg.click('#pasteE'); await pg.waitForTimeout(300);
    A.match(await pg.textContent('#msg'), /no way to measure/); A.equal((await read('Path 1').catch(() => pg.evaluate(() => ({ speeds: comp.L[0].kids[0].kids.find(p => p.name === 'Path 1').k.map(k => [k.ei[0].speed, k.eo[0].speed]) })))).speeds[0][1], 0);
    await row('Path 1').click(); await wait(); ok('angled handles on paths and colours match the real motion; easing pastes'); }
  // the work area is lighter than the rest, and follows After Effects even if its change counter does not move
  { await pg.keyboard.press('h'); await wait(); const tone = f => pg.evaluate(f => { const c = document.getElementById('cv'), r = devicePixelRatio, w = c.width / r - 52; return c.getContext('2d').getImageData(Math.round((52 + (w - 52) * f) * r), c.height - 28 * r, 1, 1).data[0]; }, f);
    const seen = async () => [await tone(.03), await tone(.4123), await tone(.97)]; const whole = await seen(); A.equal(whole[0], 21); A.equal(whole[1], 28);
    const T = await pg.evaluate(() => { const k = comp.L[0].kids[0].kids.flatMap(p => p.k.map(x => x.t)); return Math.max(...k); }); await pg.evaluate(T => { comp.workAreaStart = T * .6; comp.workAreaDuration = T * .2; }, T); await pg.waitForTimeout(500);
    A.equal(await tone(.4123), 21); A.equal(await tone(m(.7123)), 28); A.equal(await tone(m(.93)), 21); await shot('work-area'); ok('work area is shaded and follows'); await pg.evaluate(() => { comp.workAreaStart = 0; comp.workAreaDuration = 10; }); await pg.waitForTimeout(400); }
  // the list: drag over layers or parameters, fold parameters away with the arrow
  await pg.evaluate(() => { localStorage.every = 1; }); // also layers without keyframes in the list, for this part
  { await pg.keyboard.press('Escape'); const ly = i => pg.locator('.ly').nth(i), on = () => pg.evaluate(() => comp.L.map(l => +l.selected).join('')), prs = () => pg.locator('.pr:not(.far)').count(), mid = async l => { const b = await l.boundingBox(); return [b.x + 90, b.y + b.height / 2]; };
    const pull = async (a, b, key) => { const p = await mid(a), q = await mid(b); if (key) await pg.keyboard.down(key); await pg.mouse.move(...p); await pg.mouse.down(); await pg.mouse.move(...q, { steps: 6 }); if (a === b) await wait(); await pg.mouse.up(); if (key) await pg.keyboard.up(key); await pg.waitForTimeout(300); };
    const all = await prs(); A.ok(all > 5); await ly(0).locator('.tw').click(); A.equal(await prs(), 0); A.equal(await on(), '100'); await pg.waitForTimeout(600); A.equal(await prs(), 0); await ly(0).locator('.tw').click(); A.equal(await prs(), all);
    await pull(pg.locator('.pr:not(.far)', { hasText: 'Rotation' }), pg.locator('.pr:not(.far)', { hasText: 'Mask Path' })); A.equal(await pg.locator('.pr.on').count(), 3); A.equal(await on(), '100'); await shot('list'); await pg.locator('.pr:not(.far)', { hasText: 'Opacity' }).click(); A.equal(await pg.locator('.pr.on').count(), 1); await pg.locator('.pr:not(.far)', { hasText: 'Opacity' }).click(); A.equal(await pg.locator('.pr.on').count(), 0);
    if (await ly(1).locator('.tw').textContent() === '\u25BE') { await ly(1).locator('.tw').click(); await wait(); A.equal(await on(), '100'); } await ly(1).locator('.tw').click(); await pg.waitForTimeout(300); A.equal(await on(), '110'); A.ok(await prs() > all);
    await ly(2).click(); await pg.waitForTimeout(300); A.equal(await on(), '001'); await pull(ly(2), ly(1)); A.equal(await on(), '011'); await ly(0).click(); await pg.waitForTimeout(300); await pull(ly(1), ly(2), 'Control'); A.equal(await on(), '111'); await pull(ly(0), ly(2)); A.equal(await on(), '111');
    await ly(0).click(); await pg.waitForTimeout(300); A.equal(await on(), '100'); await pg.evaluate(() => { const l = document.getElementById('layers'); l.scrollTop = l.scrollHeight; }); await wait(); const L = await pg.locator('#layers').boundingBox(), end = await pg.locator('.ly,.pr').last().boundingBox(), ey = (end.y + end.height + L.y + L.height) / 2; A.ok(L.y + L.height - end.y - end.height > 20, 'room below the list'); await pg.keyboard.down('Control'); await pg.mouse.click(L.x + 80, ey); await pg.keyboard.up('Control'); await pg.waitForTimeout(300); A.equal(await on(), '100');
    await pg.mouse.click(L.x + 80, ey); await pg.waitForTimeout(600); A.equal(await on(), '000'); A.equal(await pg.locator('.ly.on').count(), 0);
    // the arrows stay as they were: parameters of a deselected layer remain listed and can be clicked
    { const far = () => pg.locator('.pr.far').count(), prs = () => pg.locator('.pr').count(), tw = i => ly(i).locator('.tw').textContent(); A.equal(await tw(0), '\u25BE'); A.equal(await far(), await prs()); const total = await prs(); A.ok(total >= all); await shot('stays-open'); await ly(0).locator('.tw').click(); await pg.waitForTimeout(200); A.equal(await tw(0), '\u25B8'); A.equal(await on(), '000', 'closing does not select'); A.equal(await prs(), total - all); await pg.waitForTimeout(700); A.equal(await tw(0), '\u25B8');
      await ly(0).locator('.tw').click(); await pg.waitForTimeout(400); A.equal(await on(), '100'); A.equal(await prs(), total); await pg.mouse.click(L.x + 80, L.y + L.height - 6); await pg.waitForTimeout(500); if (await on() !== '000') { await pg.keyboard.down('Control'); await ly(0).click(); await pg.keyboard.up('Control'); await pg.waitForTimeout(500); } A.equal(await on(), '000'); A.equal(await prs(), total);
      await pg.locator('.pr', { hasText: 'Scale' }).first().click(); await pg.waitForTimeout(500); A.equal(await on(), '100'); A.equal(await pg.locator('.pr.on').count(), 1); await pg.locator('.pr', { hasText: 'Scale' }).first().click(); await wait(); for (const i of [1, 2]) if (await tw(i) === '\u25BE') { await ly(i).locator('.tw').click(); await wait(); } A.equal(await prs(), all); A.equal(await on(), '100'); await pg.keyboard.down('Control'); await ly(0).click(); await pg.keyboard.up('Control'); await pg.waitForTimeout(500); }
    A.match(await pg.textContent('#empty'), /^Select a layer/); await pg.mouse.click(L.x + 80, ey); await ly(0).click(); await pg.waitForTimeout(400); A.equal(await on(), '100'); A.equal(await prs(), all); ok('drag over the list selects, arrows fold parameters'); }
  await pg.evaluate(() => { delete localStorage.every; });
  // separate a smoothed Position: X and Y keep the smoothing
  await pg.evaluate(() => { comp.L[0].locked = false; }); await pg.keyboard.press('Escape'); await pg.locator('.pr:not(.far)', { hasText: 'Position' }).click(); await pg.click('#smooth'); await wait(); n0 = (await undo()).length;
  await pg.click('#separate'); await wait(); A.equal((await undo()).length, n0 + 1); A.equal(await pg.locator('.pr:not(.far)', { hasText: 'X Position' }).count(), 1); A.equal(await pg.locator('.pr:not(.far)', { hasText: 'distance' }).count(), 0);
  r = await pg.evaluate(() => comp.L[0].kids[0].kids[0].fol.slice(0, 2).map(f => f.k.map(k => [k.eo[0].speed, Math.round(k.eo[0].influence), k.ot === KeyframeInterpolationType.BEZIER]))); A.deepEqual(r, [[[0, 33, true], [0, 33, true]], [[0, 33, true], [0, 33, true]]]); ok('separating keeps smoothing, one undo step');
  A.equal(await pg.locator('#update').isVisible(), false); A.ok(await pg.locator('#ver').isVisible()); await pg.click('#gear'); await pg.click('#update'); A.match(await pg.textContent('#msg'), /only works inside After Effects/); await shot('settings');
  const c0 = await pg.evaluate(() => calls); await pg.waitForTimeout(1000); console.log('idle calls/s', await pg.evaluate(() => calls) - c0);
  A.deepEqual(errs, []); console.log('ALL OK'); await b.close(); srv.close();
})().catch(e => { console.error(e); process.exit(1); });
