// The middle keyframe button
const { chromium } = require('playwright'), http = require('http'), fs = require('fs'), p = require('path'), A = require('assert');
(async () => {
  const root = p.join(__dirname, '../panel'), mime = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html' };
  const srv = http.createServer((q, r) => { const f = p.join(root, q.url === '/' ? 'index.html' : q.url.split('?')[0]); if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'content-type': mime[p.extname(f)] || 'text/plain' }); r.end(fs.readFileSync(f)); }).listen(0);
  const b = await chromium.launch(), pg = await b.newPage({ viewport: { width: 1200, height: 560 } }), errs = [];
  pg.on('pageerror', e => errs.push(e.message)); pg.setDefaultTimeout(4000);
  await pg.addInitScript(() => { localStorage.opt = localStorage.opt || JSON.stringify({ instant: true }); });
  await pg.addInitScript({ path: p.join(__dirname, 'mock-ae.js') });
  await pg.goto('http://localhost:' + srv.address().port + '/'); await pg.waitForTimeout(500);
  const out = process.argv[2], ok = m => console.log('ok', m), wait = (ms = 400) => pg.waitForTimeout(ms), shot = n => out && pg.screenshot({ path: p.join(out, n + '.png') });
  const K = i => pg.evaluate(i => comp.L[0].kids[0].kids[i].k.map(k => ({ t: k.t, v: k.v })), i), near = (a, b, e = .011, m = '') => A.ok(Math.abs(a - b) < e, m + ' ' + a + ' != ' + b), undo = async () => { await pg.keyboard.press('Escape'); await pg.click('#undo'); await wait(450); };
  const row = n => pg.locator('.pr[data-curve]', { hasText: n }), val = n => row(n).locator('input'), num = async n => parseFloat((await val(n).inputValue()).replace('\u2212', '-')), focused = () => pg.evaluate(() => document.activeElement.getAttribute('aria-label')), undos = () => pg.evaluate(() => window.undo.length);
  const time = async t => { await pg.evaluate(t => { comp.time = t; }, t); await wait(450); }, drag = async (l, dx, key) => { const b = await l.boundingBox(), x = b.x + 30, y = b.y + 9; await pg.mouse.move(x, y); if (key) await pg.keyboard.down(key); await pg.mouse.down(); await pg.mouse.move(x + dx, y, { steps: 5 }); await pg.mouse.up(); if (key) await pg.keyboard.up(key); await wait(); };
  if (!await pg.locator('.ly').nth(0).evaluate(e => e.classList.contains('on'))) { await pg.locator('.ly').nth(0).click(); await wait(); }
  const R = await K(2), O = await K(3);
  const pickR = async (n, shift) => { if (shift) await pg.keyboard.down('Shift'); await row(n).click({ position: { x: 80, y: 10 } }); if (shift) await pg.keyboard.up('Shift'); await wait(300); }, note = () => pg.textContent('#note'), press = async () => { await pg.click('#middle'); await wait(700); };
  const g = await pg.locator('#cv').boundingBox(), lines = () => pg.evaluate(() => JSON.parse(document.getElementById('cv').dataset.lines)), dot = async n => (await lines()).find(c => c.name === n).keys[1], pull = async (n, dx, dy, name) => { const [x, y] = await dot(n); await pg.mouse.move(g.x + x, g.y + y); await pg.mouse.down(); await pg.mouse.move(g.x + x + dx, g.y + y + dy, { steps: 6 }); if (name) await shot(name); await pg.mouse.up(); await wait(700); };
  const at = (k, i = 0) => { const v = x => Array.isArray(x.v) ? x.v[i] : x.v; return (v(k[1]) - v(k[0])) / (v(k[2]) - v(k[0])); };
  if (await pg.locator('.pr.on').count()) { await pg.locator('.pr.on').first().click({ position: { x: 80, y: 10 } }); await wait(); } await pg.keyboard.press('Escape'); await wait(200); await press(); A.match(await pg.textContent('#msg'), /Select two/); const O0 = await K(3), S0 = await K(1), n0 = await undos();
  await pickR('Opacity'); await pickR('Scale', true); await press(); let o = await K(3), s = await K(1); A.equal(o.length, 3); A.equal(s.length, 3); near(at(o), .5, .03); near(at(s), .5, .03); A.equal(await undos(), n0 + 1); A.match(await note(), /^2 key/); await shot('mid'); ok('a keyframe in between, on every curve');
  // the ordinary way: both move by the same amount; with Proportional on, each in proportion to its own size
  { const v = x => Array.isArray(x.v) ? x.v[0] : x.v, on = () => pg.locator('#prop').evaluate(e => e.classList.contains('on')); A.equal(await on(), false, 'off to begin with'); await pull('Scale', 0, 40); const a = await K(3), b = await K(1), dO = v(a[1]) - v(o[1]), dS = v(b[1]) - v(s[1]);
    A.ok(Math.abs(dS) > 3, 'moved ' + dS); near(dO, dS, .02, 'same amount'); await pg.click('#undo'); await wait(600); await pg.click('#prop'); await wait(); A.ok(await on()); A.equal(JSON.parse(await pg.evaluate(() => localStorage.opt)).prop, true, 'remembered'); await shot('prop'); ok('same amount, or Proportional'); }
  // one drag, any direction, both follow
  await pull('Scale', -80, 0); o = await K(3); const s1 = await K(1); A.ok(s1[1].t < s[1].t - .1); near(at(s1), at(s), .02); await pg.click('#undo'); await wait(600); A.match(await note(), /^2 key/, 'still both'); await pull('Scale', -60, 60, 'mid-drag'); s = await K(1); o = await K(3); A.ok(at(s) > .6, 'share ' + at(s)); near(at(o), at(s), .02); A.ok(s[1].t < 1); A.equal(s.length, 3); A.equal(await undos(), n0 + 4); await shot('mid-after'); ok('dragged freely, together');
  await undo(); await undo(); A.deepEqual(await K(3), O0); A.deepEqual(await K(1), S0); ok('undo');
  // on a keyframe that is already there: fits its handles, a second time changes nothing
  const raw = () => pg.evaluate(() => JSON.stringify(comp.L[0].kids[0].kids[2].k[1])); await pg.keyboard.press('Escape'); await pickR('Rotation'); const R0 = await K(2), r0 = await raw(), n1 = await undos(); await press(); const r1 = await raw(); A.notEqual(r1, r0); A.deepEqual(await K(2), R0); await press(); A.equal(await raw(), r1); A.equal(await undos(), n1 + 1); await shot('mid-fit'); ok('fits the handles of existing keyframes');
  A.deepEqual(errs, []); console.log('ALL OK'); await b.close(); srv.close();
})().catch(e => { console.log(e.message.slice(0, 600), (e.stack.match(/middle\.js:\d+:\d+/g) || []).slice(0, 2)); process.exit(1); });
