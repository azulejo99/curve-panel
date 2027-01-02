// The test panel: shows the time the plug-in sends, and sends it the value while the mouse drags.
(() => {
  const $ = id => document.getElementById(id), req = typeof cep_node !== 'undefined' ? cep_node.require : (typeof require === 'function' ? require : null), net = req && req('net');
  let sock = null, rest = '', comp = { len: 1, fps: 25, name: '' }, at = 0, playing = false, mode = 'A', drag = null, sent = null, idle = '', version = '', run = null, label = '', waits = [], errs = new Map(); const results = [];
  const put = s => { if (sock) sock.write(s + '\n'); }, show = () => { $('out').textContent = results.slice(-8).concat([...errs].map(([e, n]) => 'Error ' + e + (n > 1 ? ' (' + n + ' times)' : ''))).join('\n') || 'Nothing yet.'; };
  const mid = l => l.slice().sort((a, b) => a - b)[l.length >> 1] || 0;
  function link() {
    if (!net) { $('link').textContent = 'This only works inside After Effects.'; return; }
    const s = net.connect('\\\\.\\pipe\\curvepanel-live-test'); s.setEncoding('utf8');
    s.on('connect', () => { sock = s; rest = ''; put('hello'); });
    s.on('data', t => { rest += t; const l = rest.split('\n'); rest = l.pop(); l.forEach(hear); });
    s.on('error', () => {}); s.on('close', () => { sock = null; drag = null; $('pad').className = ''; $('link').className = ''; $('link').textContent = 'The plug-in is not answering. Is CurvePanelTest.aex in the Plug-ins folder, and was After Effects restarted?'; setTimeout(link, 1000); });
  }
  function hear(l) {
    const w = l.split(' '), k = w[0], tail = n => w.slice(n).join(' ');
    if (k === 'hi') { version = w[2]; $('link').className = 'on'; $('link').textContent = 'Connected to the plug-in.'; }
    else if (k === 'comp') comp = { len: +w[1] || 1, fps: +w[2] || 25, name: tail(3) };
    else if (k === 't') time(+w[1], w[2] === '1', +w[3], w[4]);
    else if (k === 'idle') idle = w[1] + ' turns a second, longest wait ' + w[2] + ' ms';
    else if (k === 'key') { label = tail(2); if (drag) { drag.base = +w[1]; drag.ready = true; move(); } }
    else if (k === 'nokey') { $('pad').textContent = tail(1); $('pad').className = ''; drag = null; }
    else if (k === 'did') { if (drag) { drag.cost.push(+w[1]); if (sent !== null) { waits.push(performance.now() - sent); sent = null; } move(); } }
    else if (k === 'done') { if (+w[2]) { const c = cost; results.push('Drag ' + w[1] + ', ' + label + ': ' + w[2] + ' positions, After Effects took ' + mid(c).toFixed(1) + ' ms each, there and back ' + mid(waits).toFixed(0) + ' ms (longest ' + Math.max(0, ...waits).toFixed(0) + ')'); } show(); }
    else if (k === 'err') { const e = tail(2) + ' ' + w[1]; errs.set(e, (errs.get(e) || 0) + 1); show(); }
  }
  let cost = [];
  function time(s, on, t, from) {
    if (on && !playing) run = { t, s, n: 0, gap: 0, last: t, from, jumps: 0 };
    if (on && run) { run.n++; if (run.n > 1) run.gap = Math.max(run.gap, t - run.last); run.last = t; }
    if (!on && playing && run && run.n > 5) { const d = (run.last - run.t) / 1000; results.push('Playback: ' + run.n + ' times in ' + d.toFixed(1) + ' s = ' + (run.n / d).toFixed(0) + ' a second, comp ' + comp.fps.toFixed(2) + ' fps, longest wait ' + run.gap.toFixed(0) + ' ms'); show(); }
    at = s; playing = on; $('rate').textContent = (on ? 'Playing' : 'Stopped') + '  ·  frame ' + Math.round(s * comp.fps) + (idle ? '  ·  ' + idle : '') + (from === 'item' ? '  ·  without the viewer' : '');
  }
  // The next position goes out when the last one is done, so nothing piles up
  function move() { if (!drag || !drag.ready || sent !== null || drag.want === drag.told) return; drag.told = drag.want; sent = performance.now(); put('set ' + (drag.base + drag.want)); }
  $('pad').onpointerdown = e => { if (e.button || !sock || drag) return; $('pad').setPointerCapture(e.pointerId); drag = { y: e.clientY, want: 0, told: 0, ready: false, cost: [] }; cost = drag.cost; waits = []; sent = null; $('pad').className = 'go'; $('pad').textContent = 'Dragging…'; put('begin ' + mode); };
  $('pad').onpointermove = e => { if (!drag) return; drag.want = Math.round((drag.y - e.clientY) / 2); if (drag.ready) $('pad').textContent = label + '  ' + (drag.base + drag.want).toFixed(1); move(); };
  const up = keep => { if (!drag) return; const d = drag; drag = null; $('pad').className = ''; if (keep && d.ready && d.want !== d.told) put('set ' + (d.base + d.want)); put(keep ? 'end' : 'cancel'); $('pad').textContent = 'Now press Ctrl+Z once in After Effects. Is the keyframe back where it started?'; };
  $('pad').onpointerup = () => up(true); $('pad').onpointercancel = () => up(false);
  document.querySelectorAll('[data-m]').forEach(b => { b.onclick = () => { mode = b.dataset.m; document.querySelectorAll('[data-m]').forEach(x => x.classList.toggle('on', x === b)); }; }); document.querySelector('[data-m=A]').click();
  $('copy').onclick = () => { const t = document.createElement('textarea'); t.value = 'Curve Panel Test, After Effects ' + version + '\n' + idle + '\n' + results.join('\n') + '\n' + [...errs].map(([e, n]) => 'Error ' + e + ' x' + n).join('\n'); document.body.append(t); t.select(); document.execCommand('copy'); t.remove(); $('copy').textContent = 'Copied'; setTimeout(() => { $('copy').textContent = 'Copy results'; }, 1200); };
  function draw() {
    const c = $('cv'), r = devicePixelRatio || 1, W = c.clientWidth, H = c.clientHeight, g = c.getContext('2d'); if (c.width !== Math.round(W * r)) { c.width = Math.round(W * r); c.height = Math.round(H * r); }
    g.setTransform(r, 0, 0, r, 0, 0); g.clearRect(0, 0, W, H); g.strokeStyle = '#2b2b2b'; g.lineWidth = 1; for (let i = 0; i <= 10; i++) { const x = Math.round(8 + (W - 16) * i / 10) + .5; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke(); }
    g.strokeStyle = '#5aa9ff'; g.lineWidth = 2; g.beginPath(); g.moveTo(8, H - 14); g.bezierCurveTo(W * .4, H - 14, W * .6, 14, W - 8, 14); g.stroke();
    const x = 8 + (W - 16) * Math.min(1, Math.max(0, at / comp.len)); g.strokeStyle = playing ? '#ffd24a' : '#ddd'; g.lineWidth = 1.5; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke(); requestAnimationFrame(draw);
  }
  show(); link(); draw();
})();
