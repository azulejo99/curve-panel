# Curve Panel
A Cinema 4D-inspired graph editor panel for Adobe After Effects (Windows).

Install: extract the ZIP, run `install.bat`, restart After Effects, open Window > Extensions > Curve Panel.

For developers: `panel/` is the CEP extension. `panel/js/core.js` holds the curve maths, `panel/js/host.js` and
`panel/jsx/host.jsx` talk to After Effects. Run `node build.js <version>` before every release.
Tests: `node --test test/core.test.js test/update.test.js` and `node test/ui.js` (also look, box, follow, glide) (needs Playwright).
