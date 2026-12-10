// Copies the built web game into www/, the folder Capacitor bundles into the iOS app.
// Run build.sh first (npm run ios:web does both). game.html becomes www/index.html. sw.js (the clean-up worker that
// removes the retired web version's offline copy) goes along so a phone that once installed that copy over Wi-Fi drops it.
import { cpSync, rmSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'www');
const files = [['game.html', 'index.html'], 'game.js', 'sw.js', 'vendor', 'icons', ['LICENSE', 'LICENSE.txt']]; // the MIT notice travels inside the app

rmSync(out, { recursive: true, force: true });
mkdirSync(out);
for (const e of files) {
  const [f, as] = Array.isArray(e) ? e : [e, e];
  const src = join(root, f);
  if (!existsSync(src)) throw new Error(`missing ${f}: run build.sh first`);
  cpSync(src, join(out, as), { recursive: true });
}
console.log('copied web build to www/');
