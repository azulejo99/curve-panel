// node build.js: records a fingerprint of every panel file so the Update button can check its downloads
const fs = require('fs'), p = require('path'), c = require('crypto'), d = p.join(__dirname, 'panel');
const v = JSON.parse(fs.readFileSync(p.join(d, 'version.json'))); if (process.argv[2]) v.version = process.argv[2]; v.files = {};
(function w(r) { fs.readdirSync(p.join(d, r)).sort().forEach(n => { const f = r ? r + '/' + n : n; if (fs.statSync(p.join(d, f)).isDirectory()) w(f); else if (f !== 'version.json') v.files[f] = c.createHash('sha256').update(fs.readFileSync(p.join(d, f))).digest('hex'); }); })('');
fs.writeFileSync(p.join(d, 'version.json'), JSON.stringify(v, null, 1) + '\n');
