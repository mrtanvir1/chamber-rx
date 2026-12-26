/* সার্ভিস ওয়ার্কার: অ্যাপের ফাইল ফোনে ক্যাশ করে রাখে, তাই ইন্টারনেট ছাড়াও অ্যাপ খোলে।
   সবসময় আগে ইন্টারনেট থেকে নতুন ফাইল আনার চেষ্টা করে; না পেলে ক্যাশ থেকে দেয়। */
const C = 'chamber-pro-v15';
const FILES = ['./', 'index.html', 'license.js', 'native-bridge.js', 'firebase-config.js', 'manifest.json', 'icon-192.png', 'icon-512.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(C).then(c => Promise.all(FILES.map(f => c.add(f).catch(() => null))))); self.skipWaiting(); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== C).map(x => caches.delete(x)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method !== 'GET' || new URL(r.url).origin !== location.origin) return;
  if (/admin\.html/.test(r.url)) return; /* অ্যাডমিন পাতা সবসময় অনলাইন থেকে */
  e.respondWith(
    fetch(r).then(res => { if (res.ok) { const cp = res.clone(); caches.open(C).then(c => c.put(r, cp)); } return res; })
      .catch(() => caches.match(r, { ignoreSearch: true }).then(m => m || caches.match('index.html') || caches.match('./')))
  );
});
