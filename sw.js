// Keeps a copy of the app's own files so it opens with no connection.
// It never sees journal entries. Raise VERSION whenever any file changes.
const VERSION = 'everyday-1';
const FILES = ['./', 'styles.css', 'js/app.js', 'js/util.js', 'js/vault.js', 'js/pdf.js',
  'vendor/jspdf.umd.min.js', 'fonts/bricolage.woff2', 'manifest.webmanifest',
  'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png'];

self.addEventListener('install', (e) => e.waitUntil(
  caches.open(VERSION).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' }))))));

// Other apps can share this web address, so only this app's old copies are removed.
self.addEventListener('activate', (e) => e.waitUntil(
  caches.keys()
    .then((ks) => Promise.all(ks.filter((k) => k.startsWith('everyday-') && k !== VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim())));

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.registration.scope)) return;
  const key = e.request.mode === 'navigate' ? './' : e.request;
  e.respondWith(caches.open(VERSION).then((c) => c.match(key, { ignoreSearch: true })).then((hit) => hit || fetch(e.request)));
});
