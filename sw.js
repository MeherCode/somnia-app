// Keeps the app's own files for offline use. Calls to GitHub are never stored here.
const CACHE = 'somnia-8';
const FILES = ['./', 'app.css', 'app.js', 'store.js', 'map.js', 'alerts.js', 'manifest.webmanifest', 'fonts/outfit.woff2', 'fonts/figtree.woff2', 'icons/192.png'];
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

// Alerts sent by the private repository. iPhone requires each one to show a notification.
self.addEventListener('push', e => {
  let d = {};
  try { d = e.data.json(); } catch { /* still show something */ }
  e.waitUntil(self.registration.showNotification(d.title || 'SOMNIA', { body: d.body || '', tag: d.tag, renotify: !!d.tag, icon: 'icons/192.png', data: { page: d.page || '#home' } }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const page = e.notification.data.page;
  e.waitUntil((async () => {
    const [open] = await self.clients.matchAll({ type: 'window' });
    if (!open) return self.clients.openWindow('./' + page);
    await open.focus();
    open.postMessage({ open: page });
  })());
});
