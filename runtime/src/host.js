// ホストのページ：PHP の Worker を起動し、Service Worker からのリクエストを Worker に中継する
const logEl = document.getElementById('log');
const statusEl = document.getElementById('status');
const iframe = document.getElementById('site');
const t0 = performance.now();
const log = (m) => { logEl.textContent += `[${((performance.now() - t0) / 1000).toFixed(1)}s] ${m}\n`; };

if (!('serviceWorker' in navigator)) {
  log('このブラウザでは Service Worker が使えません（プライベートウィンドウでは使えないことがあります）');
  throw new Error('Service Worker unavailable');
}

const worker = new Worker(new URL('./php-worker.js', import.meta.url), { type: 'module' });
worker.onerror = (e) => log(`Worker エラー: ${e.message || e.type}`);
let seq = 0; const pending = new Map();
let readyResolve; const ready = new Promise((r) => { readyResolve = r; });
worker.onmessage = (e) => {
  const d = e.data;
  if (d.type === 'log') return log(d.message);
  if (d.type === 'ready') return readyResolve(d.config);
  if (d.type === 'reset-done') return location.reload();
  if (d.type === 'response') { pending.get(d.id)?.(d.response); pending.delete(d.id); }
};
const phpRequest = (req) => new Promise((resolve) => { const id = ++seq; pending.set(id, resolve); worker.postMessage({ type: 'request', id, req }); });

// Service Worker からの依頼（起動が終わるまでは待たせる）
navigator.serviceWorker.addEventListener('message', async (e) => {
  if (e.data?.type !== 'php-request') return;
  await ready;
  const started = performance.now();
  const res = await phpRequest(e.data.req);
  e.ports[0].postMessage(res, res.body ? [res.body] : []);
  console.log(`${e.data.req.method} ${e.data.req.url} ${res.status} ${Math.round(performance.now() - started)}ms`);
});

await navigator.serviceWorker.register('/sw.js', { scope: '/' });
await navigator.serviceWorker.ready;
log('Service Worker 登録済み');
worker.postMessage({ type: 'boot' });
const config = await ready;
statusEl.textContent = `起動完了（${((performance.now() - t0) / 1000).toFixed(1)}秒）${config.version ? ` baserCMS ${config.version}` : ''}`;

const open = (u) => { logEl.style.display = 'none'; iframe.style.display = 'block'; iframe.src = u; };
document.getElementById('go').onclick = () => open(document.getElementById('url').value);
document.getElementById('reset').onclick = (e) => {
  e.preventDefault();
  if (confirm('このブラウザに保存した編集内容を消して、初期状態に戻しますか？')) worker.postMessage({ type: 'reset' });
};
document.getElementById('admin').onclick = (e) => { e.preventDefault(); open('/baser/admin'); };
iframe.addEventListener('load', () => { try { document.getElementById('url').value = iframe.contentWindow.location.pathname + iframe.contentWindow.location.search; } catch {} });
open(new URLSearchParams(location.search).get('open') || '/');
