// The breakdown slider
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
  const pickR = async (n, shift) => { if (shift) await pg.keyboard.down('Shift'); await row(n).click({ position: { x: 80, y: 10 } }); if (shift) await pg.keyboard.up('Shift'); await wait(300); }, S = pg.locator('#breakdown'), pct = () => pg.textContent('#downNum'), note = () => pg.textContent('#note');
  const slide = async (from, to, hold) => { const b = await S.boundingBox(), x = f => b.x + 6 + (b.width - 12) * (f + 50) / 200, y = b.y + b.height / 2; await pg.mouse.move(x(from), y); await pg.mouse.down(); await pg.mouse.move(x((from + to) / 2), y, { steps: 3 }); await pg.mouse.move(x(to), y, { steps: 3 }); if (hold) await hold(); await pg.mouse.up(); await wait(700); };
  if (await pg.locator('.pr.on').count()) { await pg.locator('.pr.on').first().click({ position: { x: 80, y: 10 } }); await wait(); } await pg.keyboard.press('Escape'); await wait(200); A.ok(await S.isDisabled()); const O3 = await K(3), P1 = await K(1);
  await pickR('Opacity'); await pickR('Scale', true); A.ok(!await S.isDisabled()); A.equal(await pct(), '50%'); const n0 = await undos();
  await slide(50, 80, async () => { A.equal((await K(3)).length, O3.length, 'nothing written yet'); await shot('down-drag'); }); let o = await K(3), q = await K(1); A.equal(o.length, 3); A.equal(q.length, 3); A.equal(await undos(), n0 + 1);
  const at = (k, i = 0) => { const g = x => Array.isArray(x.v) ? x.v[i] : x.v; return (g(k[1]) - g(k[0])) / (g(k[2]) - g(k[0])); }; near(at(o), .8, .02); near(at(q), .8, .02); near(o[1].t, (O3[0].t + O3[1].t) / 2, .021); A.match(await note(), /^2 key/); near(parseFloat(await pct()), 80, 1.6); await shot('down'); ok('one slider, a middle keyframe on every curve');
  // again: the same keyframes change, past the end is overshoot
  await slide(parseFloat(await pct()), 120); q = await K(1); A.equal(q.length, 3); near(at(q), 1.2, .02); A.equal(await undos(), n0 + 2); await shot('down-over');
  // dragging the keyframe in the graph keeps it smooth, without handles
  { const g = await pg.locator('#cv').boundingBox(), L = () => pg.evaluate(() => JSON.parse(document.getElementById('cv').dataset.lines)), s = (await L()).find(c => c.name === 'Scale').keys[1], raw = () => pg.evaluate(() => { const k = comp.L[0].kids[0].kids[1].k[1]; return JSON.stringify(k); }), before = await raw(); await pg.mouse.click(g.x + s[0], g.y + s[1]); await wait(); await pg.mouse.move(g.x + s[0], g.y + s[1]); await pg.mouse.down(); await pg.mouse.move(g.x + s[0] - 40, g.y + s[1] - 60, { steps: 5 }); await pg.mouse.up(); await wait(700); A.notEqual(await raw(), before); await shot('down-moved'); const w = await pct(); A.match(w, /%$/); await slide(parseFloat(w), 60); near(at(await K(1)), .6, .02); await undo(); await undo(); }
  ok('drag it in the graph, then slide on'); await undo(); await undo(); A.deepEqual(await K(3), O3); A.deepEqual(await K(1), P1); ok('undo');
  // Escape halfway changes nothing
  await pg.keyboard.press('Escape'); if (await pg.locator('.pr.on').count()) await pg.locator('.pr.on').first().click({ position: { x: 80, y: 10 } }); await wait(); if (!await row('Opacity').evaluate(e => e.classList.contains('on'))) await pickR('Opacity'); const n1 = await undos(); await slide(50, 90, () => pg.keyboard.press('Escape')); A.deepEqual(await K(3), O3); A.equal(await undos(), n1); ok('Escape');
  A.deepEqual(errs, []); console.log('ALL OK'); await b.close(); srv.close();
})().catch(e => { console.log(e.message.slice(0, 600), (e.stack.match(/down\.js:\d+:\d+/g) || []).slice(0, 2)); process.exit(1); });
