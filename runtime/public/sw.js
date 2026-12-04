// Service Worker：ホストのページと開発用のファイル以外を、すべて PHP（ホストのページ経由）に回す
// ホストのページと、その資産・baserCMS 一式・設定ファイル（と開発時の Vite のファイル）はそのまま通す
const PASS = [/^\/__host\//, /^\/sw\.js$/, /^\/basercms\.(zip|json)$/, /^\/@/, /^\/node_modules\//, /^\/src\//];
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin || PASS.some((re) => re.test(url.pathname))) return;
  event.respondWith(toPhp(event.request, url));
});

async function toPhp(request, url) {
  const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const host = all.find((c) => new URL(c.url).pathname.startsWith('/__host/'));
  // ホストのページが開いていないときは、ページの移動ならホストのページへ回す（開いたあとで同じ URL を iframe に出す）
  if (!host && request.mode === 'navigate') return Response.redirect(`/__host/?open=${encodeURIComponent(url.pathname + url.search)}`, 302);
  if (!host) return new Response('ホストのページ（/__host/）が開いていません', { status: 503, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  const headers = {};
  // Cookie は php-wasm 側（PHPRequestHandler の cookieStore）で持つ。SW のレスポンスでは Set-Cookie がブラウザに届かないため
  request.headers.forEach((v, k) => { if (k !== 'cookie') headers[k] = v; });
  // Referer は request.headers に入らないので足す。baserCMS の API は、Origin か Referer で同じサイトからの呼び出しかを確かめる
  if (request.referrer && request.referrer !== 'about:client' && !headers.referer) headers.referer = request.referrer;
  const body = ['GET', 'HEAD'].includes(request.method) ? undefined : await request.arrayBuffer();
  const req = { method: request.method, url: url.pathname + url.search, headers, body };
  const res = await new Promise((resolve) => {
    const ch = new MessageChannel();
    ch.port1.onmessage = (e) => resolve(e.data);
    host.postMessage({ type: 'php-request', req }, [ch.port2]);
  });
  const h = new Headers();
  for (const [k, vs] of Object.entries(res.headers)) for (const v of [].concat(vs)) { try { h.append(k, v); } catch {} }
  const nullBody = [101, 204, 205, 304].includes(res.status) || request.method === 'HEAD';
  return new Response(nullBody ? null : res.body, { status: res.status, headers: h });
}
