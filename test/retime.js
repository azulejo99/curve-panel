// Retime: vertical lines that change the timing of the selected keyframes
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
  if (!await pg.locator('.ly').count()) await wait(900);
  const T = () => pg.evaluate(() => comp.L.map(l => l.kids[0].kids.filter(q => q.k && q.k.length).map(q => q.k.map(k => +(k.t / comp.frameDuration).toFixed(3))))), lines = async () => { await wait(60); return JSON.parse(await pg.evaluate(() => document.getElementById('cv').dataset.retime) || 'null'); }, on = () => pg.locator('#retime').evaluate(e => e.classList.contains('on')), tip = () => pg.locator('#tip').evaluate(e => e.hidden ? '' : [...e.children].map(q => [...q.children].map(x => x.textContent).filter(Boolean).join(' ')).join(' | ')), cur = () => pg.evaluate(() => document.getElementById('cv').style.cursor);
  const box = await pg.locator('#cv').boundingBox(), y = box.y + box.height * .45, go = (x, dy = 0) => pg.mouse.move(box.x + x, y + dy, { steps: 6 }), all = async () => { await pg.evaluate(() => document.getElementById('cv').focus()); await pg.mouse.move(box.x + 300, box.y + 10); await pg.keyboard.press('Control+a'); await wait(); };
  // nothing selected: says what to do
  await pg.keyboard.press('Escape'); await pg.click('#retime'); await wait(); A.equal(await on(), false); A.match(await pg.textContent('#msg'), /Select the keyframes/);
  await pg.evaluate(() => { comp.L.forEach((l, i) => { l.selected = i < 2; }); }); await wait(900); await all(); const a = await T(), u = await undos(); await pg.click('#retime'); await wait(); A.ok(await on());
  { let l = await lines(); A.equal(l.length, 2, 'only the start and the end'); await shot('retime-start'); const f = (l[1] - l[0]) / 60, at = q => l[0] + q * f; // the selection runs from frame 0 to 60
    A.equal(await pg.evaluate(() => document.getElementById('cv').dataset.frame), '', 'no transform box meanwhile'); await go(at(30)); A.equal(await cur(), '', 'always the plain arrow, which cannot flicker'); await pg.mouse.down(); await pg.mouse.up(); await wait(); l = await lines(); A.equal(l.length, 3); near(l[1], at(30), 1); A.equal(await undos(), u, 'a line alone changes nothing'); A.equal(await cur(), '', 'always the plain arrow, which cannot flicker');
    await go(at(30) + 2); A.equal(await cur(), ''); await pg.mouse.down(); await go(at(15) + 2, 40); A.equal(await cur(), ''); await wait(100); A.match(await tip(), /^Line \u221215 frames now 15 \| Before it 50% as long \| After it 150% as long$/); await shot('retime'); await pg.mouse.up(); await wait(600);
    const w = t => t <= 30 ? t / 2 : 15 + (t - 30) * 1.5, b = await T(); a.forEach((L, i) => L.forEach((q, j) => q.forEach((t, k) => near(b[i][j][k], Math.round(w(t)), 1.01)))); A.equal(await undos(), u + 1); near((await lines())[1], at(15), 1); A.ok(await on(), 'stays on'); await shot('retime-after');
    // undo brings back the keyframes and the line
    await pg.click('#undo'); await wait(600); A.deepEqual(await T(), a); l = await lines(); A.equal(l.length, 3); near(l[1], at(30), 1); await pg.click('#redo'); await wait(600); A.deepEqual(await T(), b); near((await lines())[1], at(15), 1); await pg.click('#undo'); await wait(600);
    // a new line catches on a keyframe, and the same press can drag it; lines cannot cross; Escape during a drag puts everything back
    await go(at(50) - 5); await pg.mouse.down(); near((await lines())[2], at(50), 1); await go(at(5)); await wait(100); l = await lines(); A.ok(l[2] > l[1] + 2 && l[1] < at(31), 'no crossing'); (await T()).length; await pg.keyboard.press('Escape'); await pg.mouse.up(); await wait(); A.deepEqual(await T(), a); A.ok(await on()); l = await lines(); A.equal(l.length, 4); near(l[2], at(50), 1);
    // Alt+click takes a line away, but never the start or the end
    await pg.keyboard.down('Alt'); for (const q of [50, 0, 60]) { await go(at(q)); await pg.mouse.down(); await pg.mouse.up(); await wait(); } await pg.keyboard.up('Alt'); A.equal((await lines()).length, 3); A.deepEqual(await T(), a);
    // the end line stretches the last part only
    await go(at(60)); await pg.mouse.down(); await go(at(66)); await wait(100); A.match(await tip(), /^Line \+6 frames now 66 \| Before it 120% as long$/); await pg.mouse.up(); await wait(600); const c = await T(); a.forEach((L, i) => L.forEach((q, j) => q.forEach((t, k) => near(c[i][j][k], Math.round(t <= 30 ? t : 30 + (t - 30) * 1.2), 1.01)))); await pg.click('#undo'); await wait(600); A.deepEqual(await T(), a);
    // Escape ends the tool and keeps the selection, and everything works as before
    await pg.keyboard.press('Escape'); await wait(); A.equal(await on(), false); A.equal(await lines(), null); A.ok(await pg.evaluate(() => document.getElementById('cv').dataset.frame)); ok('retime'); }
  A.deepEqual(errs, []); console.log('ALL OK'); await b.close(); srv.close();
})().catch(e => { console.log(e.message.slice(0, 600), (e.stack.match(/retime\.js:\d+:\d+/g) || []).slice(0, 2)); process.exit(1); });
