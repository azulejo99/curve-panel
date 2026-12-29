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
  window.Host = { call, front, start, acts: () => acts, refused: () => refused };
})();
