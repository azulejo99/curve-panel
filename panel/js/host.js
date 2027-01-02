// The bridge to After Effects. A UXP version would replace this file and host.jsx.
(function () {
  'use strict';
  const cep = window.__adobe_cep__;
  // While a window like the colour picker is open, After Effects refuses every script and shows an error window for each one. A panel cannot see that such a window is open,
  // so after the first refusal it stops asking by itself until the mouse or the keyboard is back in the panel, which only works once that window is closed.
  let refused = false; ['mousemove', 'mousedown', 'keydown'].forEach(n => window.addEventListener(n, () => { refused = false; }, true));
  const raw = script => new Promise((ok, no) => {
    const t = setTimeout(() => { refused = true; no(new Error('After Effects is busy.')); }, 60000);
    cep.evalScript(script, r => { clearTimeout(t); ok(r); });
  });
  let acts = 0; // how often the panel itself did something that can change what is selected in After Effects
  async function call(name, arg) {
    if (/^(apply|paste|separate|loop|history|select)$/.test(name)) acts++;
    const json = JSON.stringify(arg === undefined ? null : arg).replace(/[\u007f-\uffff]/g, c => '\\u' + ('000' + c.charCodeAt(0).toString(16)).slice(-4));
    const r = await raw('$.global.CurvePanel.' + name + '(' + json + ')');
    let x; try { x = JSON.parse(r); } catch (e) { refused = true; throw new Error('After Effects did not answer (' + name + ').'); }
    if (!x.ok) { Boot.note('HOST ' + name + ' line ' + x.line + ': ' + x.error); throw new Error(x.error.replace(/ \[[^\]]*\]$/, '')); }
    return x.data;
  }
  async function start() {
    if (!cep) throw new Error('This page only works inside After Effects.');
    const file = (Boot.dir || '').replace(/\\/g, '/') + '/jsx/host.jsx';
    const r = await raw('$.evalFile(' + JSON.stringify(file).replace(/[\u007f-\uffff]/g, c => '\\u' + ('000' + c.charCodeAt(0).toString(16)).slice(-4)) + ')');
    if (r !== 'loaded') throw new Error('The After Effects script did not load: ' + r);
    Boot.host = await call('info');
    // Ask for these keys, otherwise After Effects handles them itself
    if (cep.registerKeyEventsInterest) cep.registerKeyEventsInterest(JSON.stringify([
      { keyCode: 69 }, { keyCode: 69, shiftKey: true }, { keyCode: 72 }, { keyCode: 72, shiftKey: true }, { keyCode: 83 }, { keyCode: 32 }, { keyCode: 70 }, { keyCode: 70, shiftKey: true }, { keyCode: 71 }, { keyCode: 49 }, { keyCode: 50 }, { keyCode: 46 }, { keyCode: 8 }, { keyCode: 27 }, { keyCode: 37 }, { keyCode: 39 }, { keyCode: 37, shiftKey: true }, { keyCode: 39, shiftKey: true }, { keyCode: 37, altKey: true }, { keyCode: 39, altKey: true }, { keyCode: 38 }, { keyCode: 40 }, { keyCode: 38, shiftKey: true }, { keyCode: 40, shiftKey: true },
      { keyCode: 38, altKey: true }, { keyCode: 40, altKey: true }, { keyCode: 65, ctrlKey: true }, { keyCode: 67, ctrlKey: true }, { keyCode: 86, ctrlKey: true },
      { keyCode: 90, ctrlKey: true }, { keyCode: 90, ctrlKey: true, shiftKey: true }]));
  }
  // Asks After Effects to bring this panel to the front, which gives it the keyboard; the page itself may only take it after a click
  function front() { try { if (cep && cep.requestOpenExtension) cep.requestOpenExtension('com.curvepanel.ae.main', ''); } catch (e) { Boot.note('FRONT ' + e.message); } }
  /* The plug-in, if it is installed: it says where After Effects is in time, also during playback, through a pipe on this computer.
     Without it everything works as before. Only one page can be connected, so let go of it when this one closes or reloads. */
  const need = typeof cep_node !== 'undefined' ? cep_node.require : (typeof require === 'function' ? require : null); let sock = null, gone = false, can = 0; // can: what the plug-in knows, 2 shows a drag live
  const tell = lines => { if (!sock || !can) return false; sock.write(lines.join('\n') + '\n'); return true; };
  function link(heard) { // heard: { comp } | { t, playing } | { off } | { live, a word with the rest of the line }
    let net; try { net = need && need('net'); } catch (e) { } if (!net || gone) return;
    let rest = '', on = false; const s = sock = net.connect('\\\\.\\pipe\\curvepanel-live-test'); s.setEncoding('utf8');
    s.on('connect', () => { on = true; Boot.note('PLUGIN connected'); s.write('hello\n'); });
    s.on('data', text => { if (gone) return; const l = (rest + text).split('\n'); rest = l.pop(); l.forEach(x => { const w = x.split(' ');
      if (w[0] === 't') heard({ t: +w[1], playing: w[2] === '1' }); else if (w[0] === 'comp') heard({ comp: { dur: +w[1], fps: +w[2], name: w.slice(3).join(' ') } }); else if (w[0] === 'nocomp') heard({ off: true }); else if (w[0] === 'hi') can = +w[1] || 0;
      else if (/^(did|skip|bad|no|stopped)$/.test(w[0])) heard({ live: w[0], more: w.slice(1).join(' ') }); else if (w[0] === 'err') Boot.note('PLUGIN ' + x); }); });
    s.on('error', () => {}); s.on('close', () => { can = 0; if (on) { Boot.note('PLUGIN gone'); heard({ off: true }); heard({ live: 'gone' }); } if (!gone) setTimeout(() => link(heard), 3000); });
  }
  window.addEventListener('pagehide', () => { gone = true; if (sock) sock.destroy(); });
  window.Host = { link, tell, live: () => can >= 2, call, front, start, acts: () => acts, refused: () => refused };
})();
