// Each walk points to its last complete download. Incomplete downloads are never served.
const indexName = 'kinnso-walk-index-v2';
const legacyName = 'kinnso-walk-offline-v1';
const copyPrefix = 'kinnso-walk-copy-v2-';
const walkPath = /^\/[a-z]{2}(?:-[a-z]{2})?\/walks\/([a-z0-9-]{1,80})$/i;
const dayPath = /^\/(?:zh-HK\/days\/west-kowloon|zh-tw\/days\/xinyi)\/([a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})$/;
const routeId = pathname => walkPath.exec(pathname)?.[1] ?? dayPath.exec(pathname)?.[1];
const requests = new Map();

self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

function assetURL(value, base) {
  if (!value) return null;
  const url = new URL(value, base);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return null;
  if (!url.pathname.startsWith('/_next/static/') && !/\.(?:css|m?js|woff2?|ttf|otf|png|jpe?g|webp|avif|gif|ico|svg)$/i.test(url.pathname)) return null;
  url.hash = '';
  return url.href;
}

function documentAssets(html) {
  const assets = [];
  // Next renders quoted attributes. Skip inline scripts, including serialized App Router data.
  for (const tag of html.matchAll(/<script\b([^>]*?)>[\s\S]*?<\/script\s*>|<(img|source|link)\b([^>]*?)>/gi)) {
    const name = tag[2]?.toLowerCase() ?? 'script';
    const attrs = Object.fromEntries(Array.from((tag[1] ?? tag[3]).matchAll(/\s([\w:-]+)\s*=\s*(["'])(.*?)\2/gs), m => [m[1].toLowerCase(),m[3].replaceAll('&amp;','&')]));
    if (name === 'link') {
      if (/\b(stylesheet|preload|modulepreload|icon)\b/i.test(attrs.rel)) assets.push(attrs.href);
    } else {
      assets.push(attrs.src);
      if (attrs.srcset) for (const item of attrs.srcset.split(',')) assets.push(item.trim().split(/\s+/)[0]);
    }
  }
  return assets;
}

function styleAssets(css) {
  return Array.from(css.matchAll(/url\(\s*['"]?([^'"()\s]+)['"]?\s*\)|@import\s+['"]([^'"]+)['"]/gi), m => m[1] ?? m[2]);
}

async function publishedCopy(href) {
  const response = await caches.match(href, {cacheName:indexName});
  return response ? response.json() : null;
}

function unavailableDocument(response, html) {
  // Next can stream the not-found boundary in its router payload before mounting it.
  return html.includes('data-walk-unavailable="true"') ||
    ([404,410].includes(response.status) && html.includes('data-walk-unavailable'));
}

async function rememberUnavailable(href, previous) {
  const index = await caches.open(indexName);
  await index.put(href, Response.json({unavailable:true}));
  if (previous?.name) await caches.delete(previous.name).catch(() => {});
}

async function verified(copy) {
  if (!copy?.name || !await caches.has(copy.name)) return false;
  const cache = await caches.open(copy.name);
  for (const url of copy.urls) {
    const response = await cache.match(url);
    if (!response?.ok) return false;
    await response.arrayBuffer();
  }
  return true;
}

async function download(href, walkId, loaded) {
  const previous = await publishedCopy(href);
  const name = copyPrefix + crypto.randomUUID();
  const cache = await caches.open(name);
  const options = {cache:'no-store', credentials:'same-origin', redirect:'error', signal:AbortSignal.timeout(20000)};
  try {
    const response = await fetch(href, options);
    if (!response.headers.get('content-type')?.includes('text/html')) throw Error('document');
    const html = await response.clone().text();
    if ([200,404,410].includes(response.status) && unavailableDocument(response, html)) {
      await rememberUnavailable(href, previous);
      throw Error('withdrawn');
    }
    if (response.status !== 200) throw Error('document');
    if (!html.includes(`data-offline-walk="${walkId}"`)) throw Error('walk unavailable');
    await cache.put(href, response);
    const assets = new Set();
    const add = (value, base) => { const url = assetURL(value, base); if (url) assets.add(url); };
    for (const value of [...documentAssets(html), ...loaded]) add(value, href);
    // The set also visits imports and fonts discovered while reading stylesheets.
    for (const url of assets) {
      const asset = await fetch(url, options);
      const type = asset.headers.get('content-type') ?? '';
      if (asset.status !== 200 || type.includes('text/html')) throw Error('asset');
      if (/\.css$/i.test(new URL(url).pathname) || type.includes('text/css')) {
        for (const value of styleAssets(await asset.clone().text())) add(value, url);
      }
      await cache.put(url, asset);
    }
    const copy = {name, urls:[href, ...assets]};
    if (!await verified(copy)) throw Error('incomplete cache');
    const index = await caches.open(indexName);
    await index.put(href, Response.json(copy));
  } catch (error) {
    await caches.delete(name);
    throw error;
  }
  if (previous?.name) await caches.delete(previous.name).catch(() => {});
}

self.addEventListener('message', event => {
  const data = event.data, port = event.ports[0];
  if (data?.type !== 'prepare-walk' || !port) return;
  event.waitUntil((async () => {
    let ok = false, withdrawn = false;
    try {
      const url = new URL(data.href, self.location.origin);
      if (url.origin !== self.location.origin || url.search || url.hash || routeId(url.pathname) !== data.walkId ||
        typeof data.walkId !== 'string' || typeof data.requestId !== 'string' || !Array.isArray(data.assets)) throw Error('invalid walk');
      // Serialize updates to one walk. Other walks can download concurrently.
      const earlier = requests.get(url.href) ?? Promise.resolve();
      const task = earlier.catch(() => {}).then(async () => {
        if (data.verifyOnly) return verified(await publishedCopy(url.href));
        await download(url.href, data.walkId, data.assets);
        return true;
      });
      requests.set(url.href, task);
      try { ok = await task; } finally { if (requests.get(url.href) === task) requests.delete(url.href); }
    } catch (error) { withdrawn = error?.message === 'withdrawn'; }
    port.postMessage({type:'walk-prepared', walkId:data.walkId, requestId:data.requestId, ok, withdrawn});
    port.close();
  })());
});

async function offlineResponse(request, clientId) {
  const url = new URL(request.url);
  let page = url;
  if (request.mode !== 'navigate') {
    const client = clientId && await self.clients.get(clientId);
    const from = client?.url || request.referrer;
    if (from && from !== 'about:client') page = new URL(from);
  }
  if (page.origin === self.location.origin && routeId(page.pathname)) {
    const href = page.origin + page.pathname;
    const copy = await publishedCopy(href);
    if (copy?.unavailable && request.mode === 'navigate') return new Response('此步行路線現已停止提供。', {status:410, headers:{'Content-Type':'text/plain; charset=utf-8'}});
    if (copy?.name) {
      const cached = await caches.match(request.mode === 'navigate' ? href : request, {cacheName:copy.name, ignoreVary:true});
      if (cached) return cached;
    }
  }
  // Already downloaded v1 walks can still open before their next online save.
  return await caches.match(request, {cacheName:legacyName}) || new Response('離線時未能載入。', {status:503});
}

self.addEventListener('fetch', event => {
  const request = event.request, url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (request.mode === 'navigate' ? !routeId(url.pathname) : !assetURL(url.href, url)) return;
  event.respondWith((async () => {
    let response;
    try { response = await fetch(request); } catch { return offlineResponse(request, event.clientId); }
    if (request.mode === 'navigate' && [200,404,410].includes(response.status) && response.headers.get('content-type')?.includes('text/html')) {
      const href = url.origin + url.pathname;
      const previous = await publishedCopy(href);
      const html = previous?.name ? await response.clone().text() : '';
      if (dayPath.test(url.pathname) && html.includes('data-district-read-failed="true"')) return offlineResponse(request, event.clientId);
      if (previous?.name && unavailableDocument(response, html)) {
        const earlier = requests.get(href) ?? Promise.resolve();
        const task = earlier.catch(() => {}).then(() => rememberUnavailable(href, previous));
        requests.set(href, task);
        try { await task; } finally { if (requests.get(href) === task) requests.delete(href); }
      }
    }
    return response;
  })());
});
