// Keeps the app's own files for offline use. Calls to GitHub are never stored here.
const CACHE = 'somnia-7';
const FILES = ['./', 'app.css', 'app.js', 'store.js', 'map.js', 'manifest.webmanifest', 'fonts/outfit.woff2', 'fonts/figtree.woff2', 'icons/192.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('somnia-') && k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  // Newest files first, saved copy when offline.
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const fresh = await fetch(e.request.url, { cache: 'no-cache' });
      if (fresh.ok) await cache.put(e.request, fresh.clone());
      return fresh;
    } catch (error) {
      return await cache.match(e.request, { ignoreSearch: true }) || (e.request.mode === 'navigate' && await cache.match('./')) || Response.error();
    }
  })());
});
