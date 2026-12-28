// Loads first and stands alone: updating, going back and error reports still work if the editor itself breaks.
(function () {
  'use strict';
  const $ = id => document.getElementById(id), log = [];
  const note = m => { log.push(new Date().toISOString().slice(11, 19) + ' ' + m); if (log.length > 60) log.shift(); };
  let timer;
  // keep: true for problems (stays longer), 'stay' until clicked
  const say = (m, keep) => { $('msg').textContent = m; clearTimeout(timer); if (keep !== 'stay') timer = setTimeout(() => { $('msg').textContent = ''; }, keep ? 12000 : 4000); };
  $('msg').onclick = () => say('');
  window.Boot = { note, say, version: '?', host: null };
  window.addEventListener('error', e => { note('ERROR ' + e.message + ' @' + String(e.filename).split('/').pop() + ':' + e.lineno); say('Something went wrong. Settings > Copy error report.', true); });
  window.addEventListener('unhandledrejection', e => { note('ERROR ' + (e.reason && e.reason.stack || e.reason)); say(String(e.reason && e.reason.message || e.reason), true); });

  const req = typeof cep_node !== 'undefined' ? cep_node.require : (typeof require === 'function' ? require : null);
  let fs, path, crypto, Buffer, dir, saveDir;
  if (req && location.protocol === 'file:') {
    fs = req('fs'); path = req('path'); crypto = req('crypto'); Buffer = req('buffer').Buffer;
    dir = path.dirname(req('url').fileURLToPath(location.href.split(/[?#]/)[0]));
    saveDir = path.join(req('os').homedir(), 'CurvePanelBackup');
  }
  window.Boot.dir = dir;
  // The presets live in a file of their own in the home folder, out of reach of updates. A file that cannot be read is put aside, never written over.
  const shelf = fs && path.join(req('os').homedir(), 'CurvePanelPresets'), book = shelf && path.join(shelf, 'presets.json');
  window.Boot.presets = {
    load() {
      if (!fs || !fs.existsSync(book)) return null; const text = fs.readFileSync(book, 'utf8');
      try { const d = JSON.parse(text); if (Array.isArray(d.presets)) return d.presets; } catch (e) { /* below */ }
      const aside = path.join(shelf, 'presets-damaged-' + Date.now() + '.json'); fs.writeFileSync(aside, text); note('PRESETS damaged, kept as ' + aside); say('The presets file was damaged. A copy of it was kept.', true); return null;
    },
    save(list) {
      if (!fs) return; fs.mkdirSync(shelf, { recursive: true }); const next = book + '.new'; fs.writeFileSync(next, JSON.stringify({ version: 1, presets: list }, null, 1)); fs.renameSync(next, book);
    }
  };
  const SAFE = /^(?!.*\.\.)[A-Za-z0-9_\-][A-Za-z0-9_\-./]*$/;
  const hash = buf => crypto.createHash('sha256').update(buf).digest('hex');
  const list = d => fs.readdirSync(d, { withFileTypes: true }).reduce((a, e) => a.concat(e.isDirectory() ? list(path.join(d, e.name)).map(f => e.name + '/' + f) : [e.name]), []);
  const load = d => { const m = {}; list(d).forEach(f => { m[f] = fs.readFileSync(path.join(d, f)); }); return m; };
  const store = (d, files) => Object.keys(files).forEach(f => { const p = path.join(d, f); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, files[f]); });
  const newer = (a, b) => { a = a.split('.').map(Number); b = b.split('.').map(Number); for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i]; return false; };

  function swapIn(files) {
    const old = load(dir), m = 'CSXS/manifest.xml';
    const restart = files[m] && old[m] && !Buffer.from(files[m]).equals(Buffer.from(old[m]));
    store(saveDir, old);
    try { store(dir, files); } catch (e) { store(dir, old); throw e; }
    if (restart) say('Updated. Please restart After Effects to finish.', 'stay'); else location.reload();
  }
  async function get(url) {
    const r = await fetch(url, { cache: 'no-store' });
    if (!r.ok) throw new Error(r.status === 404 ? 'Nothing found at that GitHub project.' : 'GitHub answered with error ' + r.status + '.');
    return r;
  }
  async function update() {
    const repo = $('repo').value.trim().replace(/^https:\/\/github\.com\//, '').replace(/\/$/, '');
    if (!fs) return say('Updating only works inside After Effects.');
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) { $('settings').hidden = false; return say('Add your GitHub project in Settings first.'); }
    $('update').disabled = true; say('Checking for a new version...', 'stay');
    try {
      // Pin one commit so files from two versions can never mix
      const sha = (await (await get('https://api.github.com/repos/' + repo + '/commits/HEAD')).json()).sha;
      const base = 'https://raw.githubusercontent.com/' + repo + '/' + sha + '/panel/';
      const raw = Buffer.from(await (await get(base + 'version.json')).arrayBuffer()), info = JSON.parse(raw.toString('utf8'));
      if (!newer(info.version, Boot.version)) return say('You already have the latest version.');
      const files = {};
      for (const f of Object.keys(info.files)) {
        if (!SAFE.test(f)) throw new Error('The update contains an unexpected file name.');
        const b = Buffer.from(await (await get(base + f)).arrayBuffer());
        if (hash(b) !== info.files[f]) throw new Error('The download was damaged. Nothing was changed.');
        files[f] = b;
      }
      files['version.json'] = raw;
      swapIn(files);
    } catch (e) { note('UPDATE ' + e.message); say('Update failed: ' + e.message, true); }
    finally { $('update').disabled = false; }
  }
  $('update').onclick = update;
  $('back').onclick = () => {
    if (!fs || !fs.existsSync(path.join(saveDir, 'version.json'))) return say('There is no earlier version saved yet.');
    try { swapIn(load(saveDir)); } catch (e) { note('BACK ' + e.message); say('Could not go back: ' + e.message, true); }
  };
  $('reload').onclick = () => location.reload();
  $('gear').onclick = () => { $('settings').hidden = !$('settings').hidden; $('settings').style.top = $('gear').getBoundingClientRect().bottom + 7 + 'px'; }; // right below the cog, also when the buttons take two rows
  $('report').onclick = () => {
    const t = document.createElement('textarea');
    t.value = 'Curve Panel ' + Boot.version + '\nAfter Effects: ' + JSON.stringify(Boot.host) + '\n' + navigator.userAgent + '\nUpdates: ' + (fs ? 'ready' : 'no file access') + (Boot.state ? '\nState: ' + Boot.state() : '') + '\n\n' + (log.join('\n') || 'No errors recorded.');
    document.body.appendChild(t); t.select(); document.execCommand('copy'); t.remove(); say('Error report copied. Paste it into the chat.');
  };
  $('repo').value = localStorage.repo || '';
  $('repo').onchange = () => { localStorage.repo = $('repo').value.trim(); };
  try { Boot.version = fs ? JSON.parse(fs.readFileSync(path.join(dir, 'version.json'), 'utf8')).version : 'preview'; } catch (e) { note('VERSION ' + e.message); }
  $('ver').textContent = 'v' + Boot.version;
})();
