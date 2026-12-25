// Dragging a keyframe out of sight takes the view along, smoothly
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
  const box = await pg.locator('#cv').boundingBox(), out = process.argv[2], ok = m => console.log('ok', m), wait = ms => pg.waitForTimeout(ms), m = f => .15 + .7 * f;
  const gx = f => box.x + 52 + (box.width - 52) * f, gy = f => box.y + box.height - (box.height - 24) * f, W = box.width, H = box.height;
  const views = async () => (await pg.evaluate(() => log)).filter(l => l.t.length > 1 && l.v.length > 1).map(l => { const [a, z] = [l.t[0], l.t[l.t.length - 1]], k = (z[0] - a[0]) / (z[1] - a[1]), [c, d] = [l.v[0], l.v[l.v.length - 1]], q = (d[0] - c[0]) / (d[1] - c[1]); return { at: l.at, t0: a[0] + (52 - a[1]) * k, t1: a[0] + (W - a[1]) * k, v0: c[0] + (H - c[1]) * q, v1: c[0] + (24 - c[1]) * q }; });
  const last = async () => { await pg.evaluate(() => { log.length = 0; }); await pg.evaluate(() => window.dispatchEvent(new Event('resize'))); await wait(80); const v = await views(); return v[v.length - 1]; };
  const same = (a, b, e = .02) => ['t', 'v'].forEach(k => { const s = a[k + 1] - a[k + 0]; A.ok(Math.abs(a[k + 0] - b[k + 0]) < s * e && Math.abs(a[k + 1] - b[k + 1]) < s * e, JSON.stringify([a, b])); });
  const tip = () => pg.locator('#tip').evaluate(e => e.hidden ? '' : e.textContent), key = i => pg.evaluate(i => { const k = comp.L[0].kids[0].kids[2].k; return { t: k[i].t * 25, v: k[i].v, n: k.length }; }, i), undos = () => pg.evaluate(() => undo.length);
  // No jumps: between two pictures the view moves by a small part of itself, and the speed itself never leaps
  const smooth = (l, name) => { let prev = 0; for (let i = 1; i < l.length; i++) { const s = l[i - 1].t1 - l[i - 1].t0, h = l[i - 1].v1 - l[i - 1].v0, dt = Math.max(16, l[i].at - l[i - 1].at) / 1000, v = Math.max(Math.abs(l[i].t1 - l[i - 1].t1) / s, Math.abs(l[i].t0 - l[i - 1].t0) / s, Math.abs(l[i].v1 - l[i - 1].v1) / h, Math.abs(l[i].v0 - l[i - 1].v0) / h); A.ok(v < .16, name + ' jump ' + v + ' in ' + dt); prev = v / dt; } };
  await pg.locator('.pr', { hasText: 'Rotation' }).click(); await pg.mouse.click(gx(.5), gy(.05)); await wait(200); const start = await last(), n0 = await undos();
  // a drag that stays inside leaves the view alone
  await pg.mouse.move(gx(m(1)), gy(m(1))); await pg.mouse.down(); await pg.mouse.move(gx(m(.9)), gy(m(.9)), { steps: 4 }); await wait(200); same(await last(), start, .003); await pg.mouse.move(gx(m(1)), gy(m(1)), { steps: 4 });
  // out to the right and hold: the view keeps going, the keyframe stays in sight, and it zooms out only a little
  await pg.evaluate(() => { log.length = 0; }); await pg.mouse.move(gx(1) + 25, gy(m(1)), { steps: 12 }); await wait(700); let l = await views(); smooth(l, 'right'); const r = l[l.length - 1]; if (out) await pg.screenshot({ path: p.join(out, 'follow.png') });
  A.ok(r.t1 > start.t1 + 15, 'moved ' + r.t1); const grew = (r.t1 - r.t0) / (start.t1 - start.t0); A.ok(grew > 1.05 && grew < 1.82, 'grew ' + grew); const text = await tip(), now = +text.match(/now (\d+)/)[1], then = (await views()).pop(); A.ok(now > 65 && now <= then.t1, now + ' ' + then.t1); ok('view follows to the right, zoom x' + grew.toFixed(2));
  // back inside: it comes to rest
  await pg.mouse.move(gx(.6), gy(m(1)), { steps: 5 }); await wait(600); const a = await last(); await wait(200); same(await last(), a, .001); const under = +(await tip()).match(/now (\d+)/)[1]; A.ok(Math.abs(under - (a.t0 + (a.t1 - a.t0) * .6)) < 1.5, 'the keyframe is under the mouse: ' + under); ok('stops when the mouse is back, keyframe under the mouse');
  // let go: one undo step, and the view glides to its place
  await pg.evaluate(() => { log.length = 0; }); await pg.mouse.up(); await wait(900); smooth(await views(), 'after'); A.equal(await undos(), n0 + 1); const k = await key((await key(0)).n - 1); A.ok(Math.abs(k.t - under) < .6, k.t + ' ' + under); const settled = await last(); await pg.keyboard.press('h'); await wait(80); same(await last(), settled, .003); ok('one undo step and a smooth way back');
  // up and down, and Escape brings the view home
  await pg.evaluate(() => { log.length = 0; }); await pg.mouse.move(gx(m(1)), gy(m(1))); await pg.mouse.down(); await pg.mouse.move(gx(m(1)), box.y - 20, { steps: 10 }); await wait(500); l = await views(); smooth(l, 'up'); A.ok(l[l.length - 1].v1 > settled.v1 * 1.3, 'up'); A.ok(Math.abs(l[l.length - 1].t1 - settled.t1) < .5, 'time stays'); await pg.keyboard.press('Escape'); await wait(500); same(await last(), settled, .003); await pg.mouse.up(); await wait(100); A.equal(await undos(), n0 + 1); ok('follows upwards, Escape returns');
  // a value that has reached its limit does not drag the view into nowhere
  await pg.locator('.pr', { hasText: 'Opacity' }).click(); await wait(200); const o = await last(); await pg.mouse.click(gx(.5), gy(.05)); await wait(100); await pg.mouse.move(gx(m(1)), gy(m(1))); await pg.mouse.down(); await pg.mouse.move(gx(m(1)), box.y - 30, { steps: 8 }); await wait(900); const top = await last(); A.ok(top.v1 < o.v1 + (o.v1 - o.v0) * .35, JSON.stringify([o, top])); await pg.keyboard.press('Escape'); await pg.mouse.up(); await wait(450); ok('stops at a limit');
  // with Auto zoom off the view stays where the drag left it
  await pg.click('#autozoom'); await pg.keyboard.press('h'); await wait(100); await pg.mouse.move(gx(m(1)), gy(m(1))); await pg.mouse.down(); await pg.mouse.move(gx(1) + 25, gy(m(1)), { steps: 8 }); await wait(400); await pg.mouse.move(gx(.7), gy(m(1)), { steps: 3 }); await wait(500); const left = await last(); await pg.mouse.up(); await wait(700); same(await last(), left, .003); ok('without Auto zoom the view stays');
  A.deepEqual(errs, []); console.log('ALL OK'); await b.close(); srv.close();
})().catch(e => { console.log(e.stack); process.exit(1); });
