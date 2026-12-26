// The transform box: grips, anchor, snapping, flipping
const { chromium } = require('playwright'), http = require('http'), fs = require('fs'), p = require('path'), A = require('assert');
(async () => {
  const root = p.join(__dirname, '../panel'), mime = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html' };
  const srv = http.createServer((q, r) => { const f = p.join(root, q.url === '/' ? 'index.html' : q.url.split('?')[0]); if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'content-type': mime[p.extname(f)] || 'text/plain' }); r.end(fs.readFileSync(f)); }).listen(0);
  const b = await chromium.launch(), pg = await b.newPage({ viewport: { width: 1200, height: 560 } }), errs = [];
  pg.on('pageerror', e => errs.push(e.message)); pg.setDefaultTimeout(4000);
  await pg.addInitScript(() => { localStorage.opt = localStorage.opt || JSON.stringify({ instant: true }); });
  await pg.addInitScript({ path: p.join(__dirname, 'mock-ae.js') });
  await pg.goto('http://localhost:' + srv.address().port + '/'); await pg.waitForTimeout(500);
  const box = await pg.locator('#cv').boundingBox(), out = process.argv[2], ok = m => console.log('ok', m), wait = (ms = 400) => pg.waitForTimeout(ms), shot = n => out && pg.screenshot({ path: p.join(out, n + '.png') });
  const look = async () => { await pg.evaluate(() => window.dispatchEvent(new Event('resize'))); await wait(60); const s = JSON.parse(await pg.evaluate(() => document.getElementById('cv').dataset.frame) || '{"grips":[],"ring":null}'), G = s.grips, xs = G.map(g => g[0]), ys = G.map(g => g[1]); return { n: G.length, x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys), ring: s.ring }; };
  const go = (x, y) => pg.mouse.move(box.x + x, box.y + y, { steps: 5 }), K = () => pg.evaluate(() => comp.L[0].kids[0].kids[2].k.map(k => ({ t: k.t, v: k.v }))), undos = () => pg.evaluate(() => undo.length), tip = () => pg.locator('#tip').evaluate(e => e.hidden ? '' : e.textContent), cur = () => pg.evaluate(() => document.getElementById('cv').style.cursor);
  const pull = async (a, z, mod, hold) => { await go(...a); if (mod) await pg.keyboard.down(mod); await pg.mouse.down(); await go(...z); const t = await tip(); if (hold) await hold(); await pg.mouse.up(); if (mod) await pg.keyboard.up(mod); await wait(); return t; };
  const near = (a, b, e, m) => A.ok(Math.abs(a - b) < e, (m || '') + ' ' + a + ' != ' + b), back = async () => { await pg.click('#undo'); await wait(450); A.deepEqual(await K(), k0, 'undone'); n0 = await undos(); };
  let k0, n0;
  if (!await pg.locator('.ly').nth(0).evaluate(e => e.classList.contains('on'))) await pg.locator('.ly').nth(0).click(); await wait();
  A.equal((await look()).n, 0); await pg.locator('.pr:not(.far)', { hasText: 'Rotation' }).click(); await wait();
  let q = await look(); k0 = await K(); n0 = await undos(); A.equal(q.n, 8); near(q.ring[0], (q.x0 + q.x1) / 2, 2); near(q.ring[1], (q.y0 + q.y1) / 2, 2); await shot('box'); ok('box, eight grips, anchor in the middle');
  const mx = (q.x0 + q.x1) / 2, my = (q.y0 + q.y1) / 2, h = q.y1 - q.y0 - 22, w = q.x1 - q.x0 - 22, vs = k => k.map(x => x.v), lo = Math.min(...vs(k0)), hi = Math.max(...vs(k0)), mid = (lo + hi) / 2;
  await go(mx, q.y0); A.equal(await cur(), 'ns-resize'); await go(q.x1, my); A.equal(await cur(), 'ew-resize'); await go(q.x0, q.y0); A.equal(await cur(), 'nwse-resize'); await go(q.ring[0] + 9, q.ring[1]); A.equal(await cur(), 'move'); await go(...q.ring); A.equal(await cur(), '', 'the keyframe under it wins');
  // half the height: from the bottom, and around the anchor with Ctrl
  let t = await pull([mx, q.y0], [mx, q.y0 + h / 2]), k = await K(); A.match(t, /Height5\d%|Height4\d%/); k.forEach((x, i) => { near(x.v, lo + (k0[i].v - lo) / 2, (hi - lo) * .02); near(x.t, k0[i].t, 1e-6); }); A.equal(await undos(), n0 + 1); await back(); A.deepEqual(await K(), k0);
  q = await look(); await pull([mx, q.y0], [mx, q.y0 + h / 4], 'Control'); k = await K(); k.forEach((x, i) => near(x.v, mid + (k0[i].v - mid) / 2, (hi - lo) * .02)); await back(); ok('stretching up and down, and around the anchor');
  // near the mirror image it catches exactly, on its way there it does not
  q = await look(); t = await pull([mx, q.y0], [mx, q.y0 + h + 9], 'Control', () => shot('box-flip')); A.match(t, /Height\u2212100%flipped/); k = await K(); k.forEach((x, i) => near(x.v, 2 * mid - k0[i].v, .001)); await back();
  q = await look(); t = await pull([mx, q.y0], [mx, q.y0 + h * .8], 'Control'); A.doesNotMatch(t, /flipped/); await back();
  q = await look(); t = await pull([q.x1, my], [q.x1 - w - 8, my], 'Control'); A.match(t, /Width\u2212100%flipped/); k = await K(); k.forEach((x, i) => { const o = k0[k0.length - 1 - i]; near(x.v, o.v, .001); near(x.t, k0[0].t + k0[k0.length - 1].t - o.t, .021); }); await back(); ok('flips and snaps');
  // the anchor catches on the sides and corners, and a flip around the bottom goes below it
  q = await look(); await pull([q.ring[0] + 9, q.ring[1]], [mx + 13, q.y1 - 11 - 6]); q = await look(); near(q.ring[0], mx, 2); near(q.ring[1], q.y1 - 11, 1.5); await shot('box-anchor'); A.equal(await undos(), n0);
  t = await pull([mx, q.y0], [mx, Math.min(q.y0 + 2 * h + 5, box.height - 25)], 'Control'); k = await K(); if (/flipped/.test(t)) k.forEach((x, i) => near(x.v, 2 * lo - k0[i].v, .001)); else A.ok(Math.min(...vs(k)) < lo); await back();
  await pg.keyboard.press('h'); await wait(); q = await look(); await pull([q.ring[0], q.ring[1] - 9], [q.x0 + 14, q.y1 - 23]); q = await look(); near(q.ring[0], q.x0 + 11, 1.5); near(q.ring[1], q.y1 - 11, 1.5); await pull([q.ring[0] + 9, q.ring[1]], [mx, my]); q = await look(); near(q.ring[0], mx, 12);
  await pg.mouse.dblclick(box.x + q.ring[0] + 9, box.y + q.ring[1]); await wait(); q = await look(); near(q.ring[0], (q.x0 + q.x1) / 2, 2); near(q.ring[1], (q.y0 + q.y1) / 2, 2); A.equal(await undos(), n0); ok('anchor snaps to sides and corners');
  // and on a keyframe anywhere in the box; stretching around it leaves that keyframe where it is
  { const set = v => pg.evaluate(v => { comp.L[0].kids[0].kids[2].k[1].v = v; }, v), was = k0[1].v; await set(20); await wait(1900); const a = await K(); k0 = a; q = await look(); A.equal(q.n, 8); const H = q.y1 - q.y0 - 22, ky = q.y1 - 11 - 20 / 90 * H;
    await pull([q.ring[0] + 9, q.ring[1]], [mx + 9 + 6, ky - 6]); q = await look(); near(q.ring[0], mx, 1.5); near(q.ring[1], ky, 1.5); await shot('box-key'); await pull([q.x1, q.y0], [q.x1 - 60, q.y0 + 60], 'Control'); const z = await K(); near(z[1].v, 20, .01); near(z[1].t, a[1].t, .001); A.ok(z[2].v < 89 && z[0].v > 1); await back();
    q = await look(); await pull([q.ring[0] + 9, q.ring[1]], [mx + 9 + 40, ky - 40]); q = await look(); near(q.ring[0], mx + 40, 2, 'free elsewhere'); await pg.mouse.dblclick(box.x + q.ring[0] + 9, box.y + q.ring[1]); await set(was); await wait(1900); k0 = await K(); q = await look(); ok('anchor snaps to a keyframe'); }
  // a new selection starts with the anchor in the middle; an edit does not move it
  { const again = async () => { const l = pg.locator('.pr:not(.far)', { hasText: 'Rotation' }); await pg.keyboard.press('Escape'); await wait(150); if (await l.evaluate(e => e.classList.contains('on'))) { await l.click(); await wait(200); } await l.click(); await wait(); };
    q = await look(); const y0 = q.ring[1]; await pull([q.ring[0] + 9, q.ring[1]], [mx + 9, q.y1 - 14]); q = await look(); A.ok(q.ring[1] > y0 + 50); await pull([q.x1, q.y0], [q.x1 - 60, q.y0]); q = await look(); near(q.ring[1], q.y1 - 11, 2, 'stays after an edit'); await back(); await again(); q = await look(); A.equal(q.n, 8); near(q.ring[1], (q.y0 + q.y1) / 2, 2); near(q.ring[0], (q.x0 + q.x1) / 2, 2); ok('anchor resets with a new selection'); }
  // corners, Shift, keyframes still win, a plain click on a grip changes nothing
  t = await pull([q.x1, q.y0], [q.x1 - w / 2, q.y0 + 20], 'Shift'); { const f = [...t.matchAll(/(?:Width|Height)(\d+)%/g)].map(m => +m[1]); A.equal(f.length, 2, t); near(f[0], f[1], 3); } await back(); q = await look(); await go(q.x1, my); await pg.mouse.down(); await pg.mouse.up(); await wait(); A.equal((await look()).n, 8); A.equal(await undos(), n0); ok('corners keep proportions with Shift');
  // the button
  await pg.click('#transform'); A.equal((await look()).n, 0); A.equal((await look()).ring, null); await pg.click('#transform'); A.equal((await look()).n, 8); ok('button');
  // joined Position has no height to stretch
  await pg.locator('.pr:not(.far)', { hasText: 'Position' }).first().click(); await wait(); q = await look(); A.equal(q.n, 2); const P = () => pg.evaluate(() => comp.L[0].kids[0].kids[0].k.map(k => k.t)), t0 = await P(); await pull([q.x1, (q.y0 + q.y1) / 2], [q.x1 - 60, (q.y0 + q.y1) / 2]); const t1 = await P(); near(t1[0], t0[0], 1e-6); A.ok(t1[t1.length - 1] < t0[t0.length - 1]); A.equal(t1.length, t0.length); ok('paths stretch in time');
  // redo brings the selection back as well
  await pg.click('#undo'); await wait(500); A.deepEqual(await P(), t0); A.equal((await look()).n, 2); await pg.click('#redo'); await wait(500); A.deepEqual(await P(), t1); A.equal((await look()).n, 2); ok('undo and redo keep the keyframes selected');
  // a box drawn in the list, with other layers left open
  { const ly = n => pg.locator('.ly', { hasText: n }), pr = i => pg.locator('.pr').nth(i), at = async l => { const b = await l.boundingBox(); return [b.x - box.x + 90, b.y - box.y + b.height / 2]; }, sel = () => pg.evaluate(() => comp.L.map(l => +l.selected).join('')), on = () => pg.locator('.pr.on').allTextContents(), drop = async (a, z) => { await go(...a); await pg.mouse.down(); await go(...z); await pg.mouse.up(); await wait(); };
    await ly('Título').click(); await wait(); const row = pg.locator('.pr[data-curve]').first(); A.ok(await pg.locator('.pr.far').count() >= 4); const [x, y] = await at(ly('Background')), below = [x, y + 40];
    await drop(below, await at(row)); A.equal(await sel(), '010'); A.equal((await on()).length, 1, 'from empty space over one parameter');
    await drop(below, await at(ly('Título'))); A.equal(await sel(), '011', 'whole layers'); A.equal((await on()).length, 0);
    const far = pg.locator('.pr.far'), n = await far.count(); await drop(await at(ly('Logo')), await at(far.nth(1))); A.equal(await sel(), '100', 'from a name over its own parameters'); A.equal((await on()).length, 2);
    await ly('Background').click(); await wait(); await drop(below, await at(pg.locator('.pr').nth(n - 1))); A.equal(await sel(), '110', 'parameters of two layers'); A.ok((await on()).length >= 2); await shot('list-box');
    await drop(await at(ly('Logo')), await at(ly('Título'))); A.equal(await sel(), '110', 'name to name takes layers'); A.equal((await on()).length, 0); ok('box in the list');
    // Shift adds parameters of another layer, by clicking and by drawing a box, in either order
    const P = (l, n) => pg.locator('.pr[data-layer="' + l + '"]', { hasText: n }), id = await pg.locator('.ly').evaluateAll(a => a.map(x => x.dataset.id)), names = () => pg.locator('.pr.on').evaluateAll(a => a.map(x => x.dataset.layer + x.querySelector('span').textContent)), sh = async f => { await pg.keyboard.down('Shift'); await f(); await pg.keyboard.up('Shift'); await wait(); };
    const other = await pg.evaluate(i => document.querySelector('.pr[data-layer="' + i + '"] span').textContent, id[1]), want = [id[0] + 'Rotation', id[0] + 'Scale', id[1] + other].sort();
    await ly('Logo').click(); await wait(); await drop(await at(P(id[0], 'Scale')), await at(P(id[0], 'Rotation'))); A.equal((await names()).length, 2); await sh(() => P(id[1], other).click({ position: { x: 80, y: 10 } })); A.deepEqual((await names()).sort(), want, 'Shift+click'); A.equal(await sel(), '110'); await shot('list-shift');
    await ly('Título').click(); await wait(); await P(id[1], other).click({ position: { x: 80, y: 10 } }); await wait(); await sh(async () => { await drop(await at(P(id[0], 'Scale')), await at(P(id[0], 'Rotation'))); }); A.deepEqual((await names()).sort(), want, 'Shift+drag'); A.equal(await sel(), '110');
    await sh(() => P(id[0], 'Scale').click({ position: { x: 80, y: 10 } })); A.equal((await names()).length, 2, 'Shift+click again takes it out'); await P(id[0], 'Scale').click({ position: { x: 80, y: 10 } }); await wait(); A.equal((await names()).length, 1); ok('Shift adds parameters'); }
  A.deepEqual(errs, []); console.log('ALL OK'); await b.close(); srv.close();
})().catch(e => { console.log(e.message.slice(0, 600), (e.stack.match(/box\.js:\d+:\d+/g) || []).slice(0, 2)); process.exit(1); });
