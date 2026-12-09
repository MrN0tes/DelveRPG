// Copies the built web game into www/, the folder Capacitor bundles into the iOS app.
// Run build.sh first (npm run ios:web does both). The service worker is left out: the app serves
// its files from inside the bundle, so there is nothing to cache, and 7-main.js only registers it over http(s).
import { cpSync, rmSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'www');
const files = ['index.html', 'game.js', 'manifest.webmanifest', 'vendor', 'icons'];

rmSync(out, { recursive: true, force: true });
mkdirSync(out);
for (const f of files) {
  const src = join(root, f);
  if (!existsSync(src)) throw new Error(`missing ${f}: run build.sh first`);
  cpSync(src, join(out, f), { recursive: true });
}
console.log('copied web build to www/');
