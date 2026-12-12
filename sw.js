// Termika service worker: keeps the app usable offline and on a weak signal. Forecast data is cached by
// the app itself. Raise the number with every release: the files below are stored only when it changes.
const CACHE = 'termika-v77';
const SHELL = [
  './', 'index.html', 'manifest.webmanifest',
  'css/app.css', 'css/fonts.css',
  'js/theme.js', 'js/app.js', 'js/meteo.js', 'js/sites.js', 'js/i18n.js', 'js/map.js', 'js/clubstations.js',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png', 'icons/apple-touch-icon.png', 'icons/qr.svg',
  "fonts/Barlow-400-latin-ext.woff2",
  "fonts/Barlow-400-latin.woff2",
  "fonts/Barlow-500-latin-ext.woff2",
  "fonts/Barlow-500-latin.woff2",
  "fonts/Barlow-600-latin-ext.woff2",
  "fonts/Barlow-600-latin.woff2",
  "fonts/BarlowCondensed-500-latin-ext.woff2",
  "fonts/BarlowCondensed-500-latin.woff2",
  "fonts/BarlowCondensed-600-latin-ext.woff2",
  "fonts/BarlowCondensed-600-latin.woff2",
  "fonts/BarlowCondensed-700-latin-ext.woff2",
  "fonts/BarlowCondensed-700-latin.woff2",
];

// All of them at once, so the phone never holds files of two versions, which don't work together.
const STORED = new Set(SHELL.map((u) => new URL(u, self.location.href).pathname));

self.addEventListener('install', (e) => {
  // 'reload': from the server and not from the browser's own cache.
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(url.pathname.includes('/data/') ? dataFile(e) : appFile(e, url));
});

const fromServer = (req) => fetch(new Request(req.url, { cache: 'no-cache', credentials: 'same-origin' }));
const keep = (e, cache, res) => e.waitUntil(cache.put(e.request, res.clone()).catch(() => {}));

// The app's own files: the server's copy when it arrives whole within WAIT, so updates show at once,
// otherwise the copy on the phone. After one such wait the rest of the page comes from the phone right
// away, so Termika opens in a few seconds even with a signal too weak to load anything.
const WAIT = 3000, SLOW_FOR = 30000, NEW_FOR = 60000;
let slowUntil = 0;    // the server was too slow a moment ago: files from the phone
let newUntil = 0;     // this page already runs a script newer than the phone's: the rest from the server
async function appFile(e, url) {
  const page = e.request.mode === 'navigate', script = url.pathname.endsWith('.js');
  if (page) newUntil = 0;
  const cache = await caches.open(CACHE);
  const own = await cache.match(e.request, { ignoreSearch: true });
  const saved = own || (page ? await cache.match('index.html') : undefined);
  if (saved && Date.now() < slowUntil) return saved;
  let failed = null; // what the server said instead of the file
  const server = fromServer(e.request).then(async (res) => {
    if (!res.ok) { failed = res; throw new Error(res.status); }
    return { res, body: await res.clone().arrayBuffer() }; // whole: a signal can also die halfway through a file
  });
  try {
    let got = saved ? await Promise.race([server, new Promise((ok) => setTimeout(ok, WAIT, null))]) : await server;
    if (!got && Date.now() < newUntil) got = await server;
    if (!got) {
      slowUntil = Date.now() + SLOW_FOR;
      server.catch(() => {}); // no longer waited for
      return saved;
    }
    if (saved && script && !sameBytes(got.body, await saved.clone().arrayBuffer())) {
      if (Date.now() < slowUntil) return saved; // meanwhile another file was given up on: stay with the phone's
      newUntil = Date.now() + NEW_FOR;
    }
    if (!STORED.has(url.pathname)) keep(e, cache, got.res);
    return got.res;
  } catch (err) {
    // An error page from the server (404) also means the copy on the phone, if there is one of that file.
    const copy = failed ? own || failed : saved;
    if (copy) return copy;
    throw err;
  }
}
function sameBytes(a, b) {
  const x = new Uint8Array(a), y = new Uint8Array(b);
  return x.length === y.length && x.every((v, i) => v === y[i]);
}

// Prepared data (data/…): the server's, and the last copy only when it can't be had. No time limit: the app
// shows the forecast saved on the phone while it waits.
async function dataFile(e) {
  const cache = await caches.open(CACHE);
  const saved = () => cache.match(e.request, { ignoreSearch: true });
  let res;
  try { res = await fromServer(e.request); } catch (err) {
    const old = await saved();
    if (old) return old;
    throw err;
  }
  if (!res.ok) return (await saved()) || res;
  keep(e, cache, res);
  return res;
}
