// Service worker : met l'application en cache pour un fonctionnement hors ligne.
// Pensez à incrémenter VERSION à chaque modification des fichiers pour forcer la mise à jour.
const VERSION = 'v4';
const CACHE = `habitudes-${VERSION}`;

const ASSETS = [
  './',
  './index.html',
  './styles.css',
  './js/app.js',
  './js/db.js',
  './js/dates.js',
  './js/stats.js',
  './js/gestures.js',
  './js/gamification.js',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  // cache: 'reload' contourne le cache HTTP du navigateur pour récupérer les fichiers à jour
  event.waitUntil(
    caches.open(CACHE)
      .then((c) => c.addAll(ASSETS.map((url) => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('habitudes-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Tout est servi depuis le cache de CETTE version (HTML et JavaScript toujours assortis).
// Une nouvelle version s'installe en arrière-plan, puis la page se recharge une fois pour l'utiliser.
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    if (req.mode === 'navigate') {
      return (await cache.match('./index.html')) || fetch(req);
    }
    const cached = await cache.match(req, { ignoreSearch: true });
    if (cached) return cached;
    const res = await fetch(req);
    if (res.ok) cache.put(req, res.clone());
    return res;
  })());
});

// Toucher une notification de rappel ouvre (ou ramène au premier plan) l'application
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      const client = list.find((c) => 'focus' in c);
      return client ? client.focus() : self.clients.openWindow('./');
    })
  );
});
