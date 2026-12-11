// Copies Firebase and the three fonts from node_modules into vendor/, so the app carries them and loads nothing
// from Google at start-up (App Store rule 2.5.2, and the fonts show without a connection). Run after changing the
// versions in package.json: npm install, then node tools/vendor-libs.mjs, then commit vendor/.
import { mkdirSync, readFileSync, writeFileSync, copyFileSync, existsSync } from 'node:fs';
const fb = 'node_modules/firebase/', out = 'vendor/firebase/';
mkdirSync(out, { recursive: true });
for (const m of ['app', 'auth', 'firestore', 'database']) {
  const src = readFileSync(fb + `firebase-${m}.js`, 'utf8')
    .replace(/https:\/\/www\.gstatic\.com\/firebasejs\/[\d.]+\/(firebase-[a-z-]+\.js)/g, './$1') // the modules import each other by CDN address
    .replace(/\n\/\/# sourceMappingURL=.*$/m, '');
  if (/https:\/\/www\.gstatic\.com\/firebasejs/.test(src)) throw new Error(`firebase-${m}.js still points at the CDN`);
  writeFileSync(out + `firebase-${m}.js`, src);
}
if (existsSync(fb + 'LICENSE')) copyFileSync(fb + 'LICENSE', out + 'LICENSE');
const fonts = 'vendor/fonts/';
mkdirSync(fonts, { recursive: true });
const want = { 'alegreya-sans': [400, 500, 700, 800], 'im-fell-english-sc': [400], 'spline-sans-mono': [400, 600] };
for (const [p, ws] of Object.entries(want)) {
  for (const w of ws) copyFileSync(`node_modules/@fontsource/${p}/files/${p}-latin-${w}-normal.woff2`, `${fonts}${p}-${w}.woff2`);
  const lic = `node_modules/@fontsource/${p}/LICENSE`; if (existsSync(lic)) copyFileSync(lic, `${fonts}${p}-OFL.txt`);
}
console.log('vendored firebase and fonts');
