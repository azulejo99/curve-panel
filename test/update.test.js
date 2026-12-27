// Runs the real boot.js with a pretend GitHub and a throwaway panel folder
const test = require('node:test'), A = require('assert'), fs = require('fs'), os = require('os'), p = require('path'), vm = require('vm'), url = require('url'), c = require('crypto');
const SRC = fs.readFileSync(p.join(__dirname, '../panel/js/boot.js'), 'utf8'), sha = s => c.createHash('sha256').update(s).digest('hex');
function start(files) {
  const home = fs.mkdtempSync(p.join(os.tmpdir(), 'curve-')), dir = p.join(home, 'my panel'); fs.mkdirSync(p.join(dir, 'CSXS'), { recursive: true });
  fs.writeFileSync(p.join(dir, 'version.json'), '{"version":"0.1.0","files":{}}'); fs.writeFileSync(p.join(dir, 'a.js'), 'old'); fs.writeFileSync(p.join(dir, 'CSXS/manifest.xml'), 'm1');
  const els = {}, el = id => els[id] = els[id] || { value: '', hidden: true }; let reloads = 0;
  const window = { addEventListener() {} }, localStorage = { repo: 'me/proj' };
  const boot = () => vm.runInNewContext(SRC, { window, get Boot() { return window.Boot; }, document: { getElementById: el }, localStorage, location: { protocol: 'file:', href: url.pathToFileURL(p.join(dir, 'index.html')).href, reload() { reloads++; } }, navigator: {}, setTimeout: () => 0, clearTimeout() {}, console,
    cep_node: { require: m => m === 'os' ? { homedir: () => home } : require(m) },
    fetch: async u => { const body = /api\.github/.test(u) ? '{"sha":"abc"}' : files[u.split('/abc/panel/')[1]]; return { ok: body !== undefined, status: body === undefined ? 404 : 200, json: async () => JSON.parse(body), arrayBuffer: async () => new Uint8Array(Buffer.from(body)).buffer }; } });
  boot(); return { home, presets: () => window.Boot.presets, els, boot, read: f => fs.readFileSync(p.join(dir, f), 'utf8'), reloads: () => reloads, msg: () => els.msg.textContent };
}
const ver = (v, f) => JSON.stringify({ version: v, files: Object.fromEntries(Object.entries(f).map(([k, x]) => [k, sha(x)])) });
test('updates, then goes back', async () => { const s = start({ 'version.json': ver('0.2.0', { 'a.js': 'new', 'js/b.js': 'b' }), 'a.js': 'new', 'js/b.js': 'b' });
  await s.els.update.onclick(); A.equal(s.read('a.js'), 'new'); A.equal(s.read('js/b.js'), 'b'); A.equal(s.reloads(), 1); s.boot(); A.equal(s.els.ver.textContent, 'v0.2.0'); s.els.back.onclick(); A.equal(s.read('a.js'), 'old'); A.match(s.read('version.json'), /0\.1\.0/); });
test('damaged download changes nothing', async () => { const s = start({ 'version.json': ver('0.2.0', { 'a.js': 'new' }), 'a.js': 'broken' }); await s.els.update.onclick(); A.equal(s.read('a.js'), 'old'); A.match(s.msg(), /damaged/); });
test('unsafe path refused', async () => { const s = start({ 'version.json': ver('0.2.0', { '../x.js': 'n' }) }); await s.els.update.onclick(); A.match(s.msg(), /unexpected/); });
test('same version', async () => { const s = start({ 'version.json': ver('0.1.0', {}) }); await s.els.update.onclick(); A.match(s.msg(), /latest/); A.equal(s.reloads(), 0); });
test('manifest change asks for restart', async () => { const s = start({ 'version.json': ver('0.2.0', { 'CSXS/manifest.xml': 'm2' }), 'CSXS/manifest.xml': 'm2' }); await s.els.update.onclick(); A.match(s.msg(), /restart/i); A.equal(s.reloads(), 0); });
test('presets have a file of their own; a damaged one is kept', () => {
  const s = start({}), dir = p.join(s.home, 'CurvePanelPresets'), book = p.join(dir, 'presets.json'); A.equal(s.presets().load(), null); s.presets().save([{ name: 'A' }]); s.presets().save([{ name: 'B' }]); A.equal(JSON.stringify(s.presets().load()), '[{"name":"B"}]'); A.deepEqual(fs.readdirSync(dir), ['presets.json']);
  fs.writeFileSync(book, '{"pres'); A.equal(s.presets().load(), null); const kept = fs.readdirSync(dir).find(f => /damaged/.test(f)); A.equal(fs.readFileSync(p.join(dir, kept), 'utf8'), '{"pres'); A.match(s.msg(), /damaged/);
});
