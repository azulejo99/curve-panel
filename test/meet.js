// The sign for being at the same time as a keyframe of another parameter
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
  // Rotation has keyframes at 0, 1 and 2 seconds, Opacity at 0 and 1, Scale at 0 and 2
  const c0 = await pg.locator('#cv').boundingBox(), lines = () => pg.evaluate(() => JSON.parse(document.getElementById('cv').dataset.lines)), met = async () => { await wait(80); return pg.evaluate(() => JSON.parse(document.getElementById('cv').dataset.met || '[]')); };
  const go = (x, y, steps = 6) => pg.mouse.move(c0.x + x, c0.y + y, { steps }), at = async (n, k) => (await lines()).find(c => c.name === n).keys[k], close = (a, b) => A.ok(Math.abs(a[0] - b[0]) < 1 && Math.abs(a[1] - b[1]) < 1, a + ' != ' + b);
  await pg.keyboard.press('Escape'); await wait(); if (await pg.locator('.pr.on').count()) { await pg.locator('.pr.on').first().click({ position: { x: 80, y: 10 } }); await wait(); await pg.keyboard.press('Escape'); await wait(); }
  if (!await pg.evaluate(() => JSON.parse(localStorage.opt).relative)) { await pg.click('#relative'); await wait(600); }
  const names = (await lines()).map(c => c.name); A.ok(names.includes('Rotation') && names.includes('Opacity') && names.includes('Scale'), names.join()); A.deepEqual(await met(), []);
  const K0 = await K(2), a = await at('Rotation', 1), z = await at('Rotation', 2), o = await at('Opacity', 1), px = (z[0] - a[0]) / 25; A.ok(Math.abs(o[0] - a[0]) < 1);
  // pull the middle Rotation keyframe away: the line of Opacity goes; back over it: line and ring; one frame further: gone
  await go(...a); await pg.mouse.down(); await go(a[0] + 5 * px, a[1] + 20); A.deepEqual(await met(), []); await go(a[0], a[1] + 20); let q = await met(); A.equal(q.length, 1); close(q[0], o); await shot('meet'); ok('line and ring at the same time as another parameter');
  await go(a[0] + px, a[1] + 20); A.deepEqual(await met(), []); await go(a[0] + 2 * px + 1, a[1] + 20); await pg.mouse.up(); await wait(700); const K1 = await K(2); A.ok(Math.abs(K1[1].t - K0[1].t - .08) < .001, 'no snapping ' + K1[1].t); A.deepEqual(await met(), []); await pg.click('#undo'); await wait(700); ok('no snapping');
  // its own curve does not count, and two moving together do not either
  await pg.keyboard.press('Escape'); await wait(); await go(...a); await pg.mouse.down(); await go(a[0], a[1] + 25); q = await met(); A.equal(q.length, 1, 'also straight up'); await pg.keyboard.press('Escape'); await pg.mouse.up(); await wait(); A.deepEqual(await met(), []); ok('Escape takes it away');
  await pg.click('#stacked'); await wait(600); { const s = await at('Rotation', 1), t = await at('Opacity', 1); await go(...s); await pg.mouse.down(); await go(s[0] + 4 * px, s[1]); await go(s[0], s[1] + 8); q = await met(); A.equal(q.length, 1); close(q[0], t); await shot('meet-stacked'); await pg.keyboard.press('Escape'); await pg.mouse.up(); await wait(); ok('in strips'); }
  // with movement on: a jump past a keyframe still flashes, then fades by itself
  await pg.evaluate(() => { const x = JSON.parse(localStorage.opt); delete x.instant; x.relative = true; x.stacked = false; localStorage.opt = JSON.stringify(x); }); await pg.reload(); await wait(700); await pg.evaluate(() => { window.R = 0; const f = CanvasRenderingContext2D.prototype.arc; CanvasRenderingContext2D.prototype.arc = function (x, y, r, ...s) { if (r > 12.9 && r <= 26) R++; return f.call(this, x, y, r, ...s); }; });
  await go(a[0], a[1]); await pg.mouse.down(); await go(a[0] + 10 * px, a[1] + 20, 3); await wait(700); const n0 = await pg.evaluate(() => R); await go(a[0] - 10 * px, a[1] + 20, 1); await wait(150); const n1 = await pg.evaluate(() => R); await wait(600); const n2 = await pg.evaluate(() => R); await wait(300); A.ok(n1 > n0 + 2, 'flashes ' + [n0, n1]); A.equal(await pg.evaluate(() => R), n2, 'over'); await pg.keyboard.press('Escape'); await pg.mouse.up(); ok('flashes when passed quickly');
  A.deepEqual(errs, []); console.log('ALL OK'); await b.close(); srv.close();
})().catch(e => { console.log(e.message.slice(0, 600), (e.stack.match(/meet\.js:\d+:\d+/g) || []).slice(0, 2)); process.exit(1); });
