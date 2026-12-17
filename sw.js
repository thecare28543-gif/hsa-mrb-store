/* HSA MRB STORE · offline copy of the app files.
   Server down: the page still opens from this cache and works on the PC's own data (sync.js queues the changes).
   Network first, so a new version on the server is picked up as soon as it is reachable. /api is never cached. */
const CACHE = 'hsa-mrb-store-v30';
const FILES = ['./', 'HSA_MRB_STORE.html', 'styles.css', 'mrb.css', 'sync.js', 'app.js', 'lib/xlsx.full.min.js', 'lib/three.min.js', 'lib/OrbitControls.js', 'lib/qrcode.js', 'lib/jsQR.js', 'manual.html', 'training-manual.pdf', 'HSA_MRB_STORE.th.html', 'app.th.js', 'sync.th.js', 'manual.th.html', 'lib/seagate-logo.png', 'lib/logo-anim.js'];

/* one file at a time: a file this server does not have (e.g. the manual pictures or PDF on a fresh install from the repository) must not stop the rest from being cached */
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => Promise.all(FILES.map(f => c.add(f).catch(() => null)))).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  /* the log-in and user pages always come from the server (never a cached copy) */
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.includes('/api/') || /\/(login|users)\.html$/.test(url.pathname)) return;
  e.respondWith(
    fetch(e.request)
      .then(r => {
        /* sent to the log-in page = not logged in: let the browser follow it, keep the cached app as it is */
        if (r.redirected || /\/login\.html/.test(r.url)) return r;
        if (r.ok){ const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
        return r;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('HSA_MRB_STORE.html')))
  );
});
