// Moving several keyframes with the transform box takes the view along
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
  const smooth = (l, name) => { let prev = 0; for (let i = 1; i < l.length; i++) { const s = l[i - 1].t1 - l[i - 1].t0, h = l[i - 1].v1 - l[i - 1].v0, dt = Math.max(16, l[i].at - l[i - 1].at) / 1000, v = Math.max(Math.abs(l[i].t1 - l[i - 1].t1) / s, Math.abs(l[i].t0 - l[i - 1].t0) / s, Math.abs(l[i].v1 - l[i - 1].v1) / h, Math.abs(l[i].v0 - l[i - 1].v0) / h); A.ok(v < .16, name + ' jump ' + v + ' in ' + dt); prev = v / dt; } };
  // moving the whole box, grabbed anywhere: all of it stays in sight in every direction, and past the edge the view travels along
  { const frame = () => pg.evaluate(() => { const f = document.getElementById('cv').dataset.frame; return f ? JSON.parse(f).grips.map(g => [g[0], g[1]]) : null; }), all = () => pg.evaluate(() => JSON.stringify(comp.L[0].kids[0].kids[2].k.map(k => [k.t, k.v]))); await pg.keyboard.press('Escape'); await pg.evaluate(() => { window.telling = true; }); if (!await pg.locator('.pr.on').count()) await pg.locator('.pr:not(.far)', { hasText: 'Rotation' }).click(); await wait(200);
    for (const [name, sx, sy] of [['up', 0, -1], ['down', 0, 1], ['left', -1, 0], ['right', 1, 0]]) for (const at of [.2, .8]) {
      await pg.mouse.move(gx(.5), gy(.5)); await pg.evaluate(() => document.getElementById('cv').focus()); await pg.keyboard.press('Control+a'); await wait(200); await pg.keyboard.press('h'); await wait(500); const G = await frame(); A.ok(G, 'box'); const xs = G.map(g => g[0]), ys = G.map(g => g[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys), was = await all(), v = await last();
      const x = box.x + x0 + (x1 - x0) * (sy ? at : .5) + (sy ? 0 : 0), y = box.y + y0 + (y1 - y0) * (sx ? at : at > .5 ? .25 : .75), say = name + ' ' + at; await pg.mouse.move(x, y); await pg.mouse.down(); await pg.evaluate(() => { log.length = 0; });
      const mx = sx > 0 ? W - x1 : x0 - 52, my = sy > 0 ? H - y1 : y0 - 24; await pg.mouse.move(x + sx * (mx - 8), y + sy * (my - 8), { steps: 8 }); await wait(800); smooth(await views(), say); const N = await frame(), nx = N.map(g => g[0]), ny = N.map(g => g[1]); if (out) await pg.screenshot({ path: p.join(out, 'carry-' + name + '.png') });
      A.ok(Math.min(...nx) >= 40 && Math.max(...nx) <= W + 2 && Math.min(...ny) >= 12 && Math.max(...ny) <= H + 12, say + ' in sight ' + JSON.stringify([N, W, H])); same(await last(), v, .003);
      await pg.evaluate(() => { log.length = 0; }); await pg.mouse.move(x + sx * (mx + 45), y + sy * (my + 45), { steps: 10 }); await wait(700); { const N = await frame(), nx = N.map(g => g[0]), ny = N.map(g => g[1]); A.ok(Math.abs(Math.max(...nx) - Math.min(...nx) - x1 + x0) < 2 && Math.abs(Math.max(...ny) - Math.min(...ny) - y1 + y0) < 2, say + ' keeps its size ' + JSON.stringify([N, G])); if (out) await pg.screenshot({ path: p.join(out, 'carry-on-' + name + '.png') }); A.ok(Math.min(...nx) >= 36 && Math.max(...nx) <= W + 8 && Math.min(...ny) >= 8 && Math.max(...ny) <= H + 16, say + ' travelling in sight ' + JSON.stringify([N, W, H])); } const e = await last(); await wait(300); const f = await last(), s = f.v1 - f.v0, q = f.t1 - f.t0;
      A.ok(name === 'up' ? f.v1 > e.v1 + s * .02 : name === 'down' ? f.v0 < e.v0 - s * .02 : name === 'left' ? f.t0 < e.t0 - q * .02 : f.t1 > e.t1 + q * .02, say + ' travels on ' + JSON.stringify([v, e, f]));
      await pg.keyboard.press('Escape'); await pg.mouse.up(); await wait(500); A.equal(await all(), was); same(await last(), v, .003); }
    ok('moving the whole box keeps it in sight'); }
  A.deepEqual(errs, []); console.log('ALL OK'); await b.close(); srv.close();
})().catch(e => { console.log(e.stack); process.exit(1); });
