// Live in the viewport: After Effects follows a drag while it is going on, with one step to undo in the end
const { chromium } = require('playwright'), http = require('http'), fs = require('fs'), p = require('path'), A = require('assert');
(async () => {
  const root = p.join(__dirname, '../panel'), mime = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html' };
  const srv = http.createServer((q, r) => { const f = p.join(root, q.url === '/' ? 'index.html' : q.url.split('?')[0]); if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'content-type': mime[p.extname(f)] || 'text/plain' }); r.end(fs.readFileSync(f)); }).listen(0);
  const b = await chromium.launch(), pg = await b.newPage({ viewport: { width: 1100, height: 520 } }), errs = [];
  pg.on('pageerror', e => errs.push(e.message)); pg.setDefaultTimeout(4000);
  await pg.addInitScript({ path: p.join(__dirname, 'mock-ae.js') });
  await pg.addInitScript(() => { // note every picture: where the ruler and the value numbers are, which gives the exact view
    window.log = []; const P = CanvasRenderingContext2D.prototype, f = P.fillText; let cur = null;
    P.fillText = function (t, x, y) { const now = performance.now(); if (!cur || now - cur.at > 3) { cur = { at: now, t: [], v: [] }; log.push(cur); } if (this.textAlign === 'left' && y === 12) cur.t.push([+t, x - 3]); if (this.textAlign === 'right') cur.v.push([parseFloat(t), y]); return f.apply(this, arguments); };
  });
  await pg.goto('http://localhost:' + srv.address().port + '/'); await pg.waitForTimeout(500);
  const box = await pg.locator('#cv').boundingBox().then(b => ({ ...b, width: b.width - 52, height: b.height - 20 })), out = process.argv[2], ok = m => console.log('ok', m), wait = ms => pg.waitForTimeout(ms), m = f => .15 + .7 * f;
  const gx = f => box.x + 52 + (box.width - 52) * f, gy = f => box.y + box.height - (box.height - 24) * f, W = box.width, H = box.height;
  const views = async () => (await pg.evaluate(() => log)).filter(l => l.t.length > 1 && l.v.length > 1).map(l => { const [a, z] = [l.t[0], l.t[l.t.length - 1]], k = (z[0] - a[0]) / (z[1] - a[1]), [c, d] = [l.v[0], l.v[l.v.length - 1]], q = (d[0] - c[0]) / (d[1] - c[1]); return { at: l.at, t0: a[0] + (52 - a[1]) * k, t1: a[0] + (W - a[1]) * k, v0: c[0] + (H - c[1]) * q, v1: c[0] + (24 - c[1]) * q }; });
  const last = async () => { await pg.evaluate(() => { log.length = 0; }); await pg.evaluate(() => window.dispatchEvent(new Event('resize'))); await wait(80); const v = await views(); return v[v.length - 1]; };
  const same = (a, b, e = .02) => ['t', 'v'].forEach(k => { const s = a[k + 1] - a[k + 0]; A.ok(Math.abs(a[k + 0] - b[k + 0]) < s * e && Math.abs(a[k + 1] - b[k + 1]) < s * e, JSON.stringify([a, b])); });
  const tip = () => pg.locator('#tip').evaluate(e => e.hidden ? '' : e.textContent), key = i => pg.evaluate(i => { const k = comp.L[0].kids[0].kids[2].k; return { t: k[i].t * 25, v: k[i].v, n: k.length }; }, i), undos = () => pg.evaluate(() => undo.length);
  // No jumps: between two pictures the view moves by a small part of itself, and the speed itself never leaps
  const all = () => pg.evaluate(() => JSON.stringify(comp.L[0].kids[0].kids.map(x => x.k))), on = () => pg.evaluate(() => JSON.parse(localStorage.opt).viewport), errsNone = () => A.deepEqual(errs, []);
  await pg.locator('.pr:not(.far)', { hasText: 'Rotation' }).click(); await wait(300); const first = await all();
  // off: nothing changes in After Effects before letting go
  const from = await pg.evaluate(() => { const l = JSON.parse(document.getElementById('cv').dataset.lines || '[]').find(l => l.name === 'Rotation'); return l && l.keys[2]; });
  const v = await last(), k = await key(2), px = from ? box.x + from[0] : box.x + 52 + (k.t - v.t0) / (v.t1 - v.t0) * (W - 52), py = from ? box.y + from[1] : box.y + H - (k.v - v.v0) / (v.v1 - v.v0) * (H - 24);
  await pg.mouse.click(px, py); await wait(200); const grab = async (dy = -30) => { await pg.mouse.move(px, py); await pg.mouse.down(); await pg.mouse.move(px, py - dy / 2, { steps: 4 }); await pg.mouse.move(px, py + (dy < 0 ? -dy : dy), { steps: 4 }); await wait(250); };
  await grab(); A.equal(await all(), first, 'off'); await pg.keyboard.press('Escape'); await pg.mouse.up(); await wait(400); A.equal(await all(), first); ok('off by default');
  await pg.evaluate(() => document.getElementById('viewport').click()); A.equal(await on(), true);
  // on: it follows, again and again
  await pg.evaluate(() => { window.undone = 0; window.back = []; const f = app.executeCommand; app.executeCommand = function (id) { const r = f.call(app, id); if (id === 16) { undone++; back.push(comp.L[0].kids[0].kids[2].k[2].v); } return r; }; });
  { await pg.mouse.move(px, py); await pg.mouse.down(); for (let i = 1; i <= 5; i++) { await pg.mouse.move(px + i, py + i * 9); await wait(110); } const u = await pg.evaluate(() => undone); A.equal(u, 0, 'nothing is undone on the way'); A.ok(Math.abs((await key(2)).v - k.v) > 3); for (let i = 6; i <= 36; i++) { await pg.mouse.move(px + i, py + i * 2); await wait(75); } const many = await pg.evaluate(() => back); A.ok(many.length > 5 && many.length < 70, 'some undone ' + many.length); A.ok(many.every(x => Math.abs(x - k.v) > 1e-6), 'never back at the start'); const u0 = many.length; await pg.keyboard.press('Escape'); await pg.mouse.up(); await wait(500); A.equal(await all(), first, 'a long drag comes back'); A.ok(await pg.evaluate(() => undone) - u0 <= 9, 'little to tidy up at the end'); ok('no undo on the way'); }
  await grab(); const a = await key(2); A.ok(Math.abs(a.v - k.v) > 3, 'follows ' + a.v); await pg.mouse.move(px, py + 60, { steps: 4 }); await wait(250); const c = await key(2); A.ok(Math.abs(c.v - k.v) > Math.abs(a.v - k.v) + 3, 'keeps following ' + c.v);
  await pg.mouse.up(); await wait(900); const done = await key(2); A.ok(Math.abs(done.v - c.v) < 1.5, done.v + ' ' + c.v); const after = await all(); A.notEqual(after, first);
  await pg.click('#undo'); await wait(900); A.equal(await all(), first, 'one step to undo'); await pg.click('#redo'); await wait(900); A.equal(await all(), after); await pg.click('#undo'); await wait(900); ok('follows the drag, one step to undo');
  // Escape, and back to the start, leave nothing behind; the step before stays
  await pg.mouse.click(px, py); await wait(200); await grab(); A.notEqual(await all(), first); await pg.keyboard.press('Escape'); await pg.mouse.up(); await wait(600); A.equal(await all(), first, 'Escape');
  await grab(); A.notEqual(await all(), first); await pg.mouse.move(px, py, { steps: 5 }); await wait(300); A.equal(await all(), first, 'back at the start'); await pg.mouse.up(); await wait(500); A.equal(await all(), first); ok('Escape and the way back');
  // numbers: by dragging and with the arrow keys
  await pg.mouse.click(px, py); await wait(300); const f = await pg.locator('#f_keyValue').boundingBox(); await pg.mouse.move(f.x + 8, f.y + 9); await pg.mouse.down(); await pg.mouse.move(f.x + 40, f.y + 9, { steps: 6 }); await wait(300); A.equal((await key(2)).v, k.v + 32); await pg.mouse.up(); await wait(900); A.equal((await key(2)).v, k.v + 32); await pg.click('#undo'); await wait(900); A.equal(await all(), first);
  await pg.click('#f_keyValue'); for (let i = 0; i < 6; i++) { await pg.keyboard.press('ArrowUp'); await wait(70); } A.ok((await key(2)).v > k.v, 'arrow keys'); await wait(1200); A.equal((await key(2)).v, k.v + 6); await pg.keyboard.press('Escape'); await pg.click('#undo'); await wait(900); A.equal(await all(), first); ok('numbers too');
  // time: keyframes that move sideways and pass another one come back complete
  await pg.mouse.click(px, py); await wait(200); await pg.mouse.move(px, py); await pg.mouse.down(); await pg.mouse.move(gx(.3), py, { steps: 12 }); await wait(300); A.ok((await key(1)).t !== 25 || (await key(0)).n < 3, 'moved'); await pg.mouse.move(gx(.6), py, { steps: 6 }); await wait(300); await pg.mouse.up(); await wait(900); A.equal((await key(0)).n, 3); await pg.click('#undo'); await wait(900); A.equal(await all(), first); ok('sideways past another keyframe');
  // After Effects takes long: the panel waits for it and still ends right
  await pg.mouse.click(px, py); await wait(200); await pg.evaluate(() => { const c = window.__adobe_cep__, f = c.evalScript.bind(c); window.most = 0; let n = 0; c.evalScript = (s, cb) => { if (!/\.live\(/.test(s)) return f(s, cb); most = Math.max(most, ++n); setTimeout(() => f(s, r => { n--; cb(r); }), 200); }; }); await grab(); await pg.mouse.move(px, py + 70, { steps: 8 }); await pg.mouse.up(); await wait(1500); A.equal(await pg.evaluate(() => most), 1, 'one at a time'); const slow = await all(); A.notEqual(slow, first); await pg.click('#undo'); await wait(900); A.equal(await all(), first); ok('slow After Effects');
  // something else changed meanwhile: it stops, says so, and undoes nothing of that
  await pg.mouse.click(px, py); await wait(200); await grab(); await wait(300); await pg.evaluate(() => { comp.L[0].kids[0].kids[2].k[0].v = 12; app.project.revision += 1; }); await pg.mouse.move(px, py + 50, { steps: 4 }); await wait(900); await pg.mouse.up(); A.equal(await on(), false); A.match(await pg.textContent('#msg'), /Live in the viewport/); A.equal((await key(0)).v, 12); ok('stops when it cannot be sure');
  errsNone(); console.log('ALL OK'); await b.close(); srv.close();
})().catch(e => { console.log(e.stack); process.exit(1); });
