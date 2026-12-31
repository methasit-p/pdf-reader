// Keeps the app itself on the device. PDFs are kept in IndexedDB, never here.
const CACHE = 'app-VERSION'
const FILES = [/*FILES*/]

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()))
})
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('app-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()))
})
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url)
  if (e.request.method !== 'GET' || url.origin !== location.origin) return
  const save = (r) => {
    if (r.ok) { const copy = r.clone(); e.waitUntil(caches.open(CACHE).then((c) => c.put(e.request, copy))) }
    return r
  }
  if (e.request.mode === 'navigate') e.respondWith(fetch(e.request).then(save).catch(() => caches.match('./')))
  else e.respondWith(caches.match(e.request).then((hit) => hit || fetch(e.request).then(save)))
})
