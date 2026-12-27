// Playing frame by frame from the panel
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
  const at = () => pg.evaluate(() => Math.round(comp.time / comp.frameDuration * 100) / 100), on = () => pg.locator('#play').evaluate(e => e.classList.contains('on')), work = (a, d) => pg.evaluate(([a, d]) => { comp.workAreaStart = a; comp.workAreaDuration = d; }, [a, d]);
  if (!await pg.locator('.ly').count()) await wait(900); await pg.evaluate(() => { comp.L[0].selected = true; window.seen = []; let t = comp.time; Object.defineProperty(comp, 'time', { get: () => t, set: x => { t = x; seen.push([Math.round(x / comp.frameDuration), performance.now()]); }, configurable: true }); }); await wait(900);
  // real speed, every frame once, no undo steps, round and round between in and out
  await work(.4, .8); await wait(900); const u = await pg.evaluate(() => window.undo.length); await pg.click('#play'); await wait(100); A.ok(await on()); await wait(1900); await shot('play'); let s = await pg.evaluate(() => seen.slice()); A.ok(s.length > 42 && s.length < 54, 'frames in 2 s: ' + s.length); s.forEach(([f], i) => A.equal(f, 10 + i % 20)); A.equal(await pg.evaluate(() => window.undo.length), u);
  await pg.click('#play'); A.ok(!await on()); await wait(60); const n = await pg.evaluate(() => seen.length); await wait(300); A.equal(await pg.evaluate(() => seen.length), n, 'stopped'); A.equal(await pg.textContent('#msg'), ''); ok('plays between in and out at the right speed');
  // goes on from where the time is; Escape stops and leaves the selection
  await pg.evaluate(() => { comp.time = .6; }); await wait(900); await pg.evaluate(() => { seen.length = 0; document.getElementById('cv').focus(); }); await pg.keyboard.press('Control+a'); const note = await pg.textContent('#note'); await pg.click('#play'); await wait(200); A.equal((await pg.evaluate(() => seen[0]))[0], 16); await pg.keyboard.press('Escape'); A.ok(!await on()); A.equal(await pg.textContent('#note'), note); ok('starts at the line, Escape stops');
  // the time moved by hand in After Effects, or in the ruler: stops there
  await pg.click('#play'); await wait(200); await pg.evaluate(() => { comp.time = 3; }); await wait(200); A.ok(!await on()); A.equal(await at(), 75); await pg.click('#play'); await wait(150); const c = await pg.locator('#cv').boundingBox(); await pg.mouse.click(c.x + 400, c.y + 10); await wait(200); A.ok(!await on()); const h = await at(); await wait(200); A.equal(await at(), h); ok('moving the time stops it');
  // an edit while playing works, and playing goes on; a slow After Effects still gets every frame
  await pg.click('#play'); await wait(150); const e0 = await pg.evaluate(() => window.undo.length); await pg.evaluate(() => document.getElementById('cv').focus()); await pg.keyboard.press('e'); await wait(900); A.ok(await pg.evaluate(() => window.undo.length) > e0); A.ok(await on()); await pg.click('#play');
  await pg.evaluate(() => { const cep = window.__adobe_cep__, f = cep.evalScript; cep.evalScript = (q, cb) => /\.step\(/.test(q) ? setTimeout(() => f.call(cep, q, cb), 90) : f.call(cep, q, cb); seen.length = 0; }); await pg.click('#play'); await wait(3600); await pg.click('#play'); s = await pg.evaluate(() => seen.map(x => x[0])); s.slice(1).forEach((f, i) => A.equal(f, s[i] === 29 ? 10 : s[i] + 1)); A.match(await pg.textContent('#msg'), /^Played at \d+ of 25 frames per second/); ok('edits and slow compositions');
  // another composition stops it
  await pg.click('#play'); await wait(200); await pg.evaluate(() => { const q = new CompItem('Other', [comp.L[2]]); q.id = 901; app.project.activeItem = q; }); await wait(500); A.ok(!await on()); ok('another composition');
  A.deepEqual(errs, []); console.log('ALL OK'); await b.close(); srv.close();
})().catch(e => { console.log(e.message.slice(0, 600), (e.stack.match(/play\.js:\d+:\d+/g) || []).slice(0, 2)); process.exit(1); });
