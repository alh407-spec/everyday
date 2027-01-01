// Keeps a copy of the app's own files so it opens with no connection.
// It never sees journal entries. Raise VERSION whenever any file changes.
const VERSION = 'everyday-5';
const FILES = ['./', 'styles.css', 'js/app.js', 'js/util.js', 'js/vault.js', 'js/pdf.js', 'js/layout.js',
  'js/pdfview.js', 'vendor/jspdf.umd.min.js', 'vendor/pdfjs/pdf.min.mjs', 'vendor/pdfjs/pdf.worker.min.mjs',
  'vendor/pdfjs/wasm/jbig2_nowasm_fallback.js', 'vendor/pdfjs/wasm/openjpeg_nowasm_fallback.js',
  'fonts/bricolage.woff2', 'manifest.webmanifest',
  'icons/script-a-180.png', 'icons/script-a-192.png', 'icons/script-a-512.png',
  ...['FoxitDingbats.pfb', 'FoxitFixed.pfb', 'FoxitFixedBold.pfb',
    'FoxitFixedBoldItalic.pfb', 'FoxitFixedItalic.pfb', 'FoxitSerif.pfb',
    'FoxitSerifBold.pfb', 'FoxitSerifBoldItalic.pfb', 'FoxitSerifItalic.pfb',
    'FoxitSymbol.pfb', 'LiberationSans-Bold.ttf', 'LiberationSans-BoldItalic.ttf',
    'LiberationSans-Italic.ttf', 'LiberationSans-Regular.ttf'].map((f) => 'vendor/pdfjs/fonts/' + f)];

self.addEventListener('install', (e) => e.waitUntil(
  caches.open(VERSION).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' }))))
    .then(() => self.skipWaiting())));

// Other apps can share this web address, so only this app's old copies are removed.
self.addEventListener('activate', (e) => e.waitUntil(
  caches.keys()
    .then((ks) => Promise.all(ks.filter((k) => k.startsWith('everyday-') && k !== VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim())));

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.registration.scope)) return;
  // A link with a ? on the end asks for the newest page. The install link uses it, because
  // the iPad takes the Home Screen icon from whichever page is showing at that moment.
  if (e.request.mode === 'navigate' && new URL(e.request.url).search) {
    e.respondWith(fetch(e.request, { cache: 'reload' }).catch(() => caches.open(VERSION).then((c) => c.match('./'))));
    return;
  }
  const key = e.request.mode === 'navigate' ? './' : e.request;
  e.respondWith(caches.open(VERSION).then((c) => c.match(key, { ignoreSearch: true })).then((hit) => hit || fetch(e.request)));
});
