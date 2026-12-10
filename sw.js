// Delve RPG used to be playable in the browser, with this file keeping an offline copy on the device. The game is
// now a phone and tablet app, so this replacement removes that copy: browsers that installed the old one fetch it
// on their next visit, delete every cache, unregister, and reload the page they had open (now the landing page).
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) await caches.delete(k);
    await self.registration.unregister();
    for (const c of await self.clients.matchAll({ type: 'window' })) c.navigate(c.url).catch(() => {});
  })());
});
