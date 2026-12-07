/* 하루사이: 정적 앱과 공개 학습 JSON만 오프라인에 저장한다. */
const SHELL_CACHE = 'haru-sci-shell-v3';
const DATA_CACHE = 'haru-sci-data-v3';
const PREVIOUS_DATA_CACHE = 'haru-sci-data-v2';

const SHELL_ASSETS = [
  '/', '/index.html', '/manifest.json', '/guide.html',
  '/favicon-32.png', '/favicon-16.png', '/apple-touch-icon.png',
  '/icon-192.png', '/icon-512.png',
  '/fonts/LaundryGothic-Regular.woff', '/fonts/LaundryGothic-Bold.woff',
  '/fonts/NotoSerifKR-700.woff2',
];

const STARTER_DATA = [
  '/data/index.json', '/data/stories/index.json', '/data/topics/p1-motion.json',
];

function isLearningData(url) {
  return url.origin === self.location.origin && !url.search &&
    /^\/data\/(?:index|(?:topics|stories|diagnostics)\/[a-z0-9-]+)\.json$/.test(url.pathname);
}

self.addEventListener('install', (event) => {
  const fresh = (path) => new Request(new URL(path, self.location.origin), { cache: 'reload' });
  event.waitUntil(Promise.all([
    caches.open(SHELL_CACHE).then((cache) => cache.addAll(SHELL_ASSETS.map(fresh))),
    caches.open(DATA_CACHE).then((cache) => cache.addAll(STARTER_DATA.map(fresh))),
  ]).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    // 이전에 열어 둔 공개 학습 JSON은 유지하되, 새 버전의 기본 자료는 덮어쓰지 않는다.
    if (keys.includes(PREVIOUS_DATA_CACHE)) {
      const [oldCache, data] = await Promise.all([caches.open(PREVIOUS_DATA_CACHE), caches.open(DATA_CACHE)]);
      for (const request of await oldCache.keys()) {
        if (!isLearningData(new URL(request.url)) || await data.match(request)) continue;
        const response = await oldCache.match(request);
        if (canStore(response)) await data.put(request, response).catch(() => {});
      }
    }
    await Promise.all(keys.filter((key) =>
      /^haru-sci-(?:shell|data)-/.test(key) && key !== SHELL_CACHE && key !== DATA_CACHE
    ).map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

function canStore(response) {
  return response && response.ok && !response.redirected &&
    !/\b(?:no-store|private)\b/i.test(response.headers.get('Cache-Control') || '');
}

function network(request, cacheTask, cacheKey, revalidate) {
  return fetch(request, revalidate ? { cache: 'no-cache' } : undefined)
    .then(async (response) => {
      if (canStore(response)) {
        // 클론을 즉시 만들고 캐시 실패는 요청 자체의 실패로 취급하지 않는다.
        const copy = response.clone();
        await cacheTask.then((cache) => cache.put(cacheKey, copy)).catch(() => {});
      }
      return response;
    });
}

const offlineResponse = () => new Response('Offline', { status: 503 });

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin ||
      url.pathname === '/api' || url.pathname.startsWith('/api/')) return;

  if (isLearningData(url)) {
    const cacheTask = caches.open(DATA_CACHE);
    const cached = cacheTask.then((cache) => cache.match(request)).catch(() => undefined);
    const fresh = network(request, cacheTask, request, true).catch(offlineResponse);
    event.waitUntil(fresh.then(() => {}));
    event.respondWith(cached.then((hit) => hit || fresh));
    return;
  }

  if (!SHELL_ASSETS.includes(url.pathname) || (url.search && request.mode !== 'navigate')) return;
  const cacheTask = caches.open(SHELL_CACHE);
  const cacheKey = new Request(new URL(url.pathname, self.location.origin));
  event.respondWith(network(request, cacheTask, cacheKey, false).catch(async () => {
    const cached = await cacheTask.then((cache) => cache.match(cacheKey)).catch(() => undefined);
    return cached || offlineResponse();
  }));
});
