// PHP の Worker：php-wasm を起動し、baserCMS 一式を展開してリクエストに答える
import { loadWebRuntime } from '@php-wasm/web';
import { PHP, PHPRequestHandler, setPhpIniEntries } from '@php-wasm/universal';
import { createSpawnHandler } from '@php-wasm/util';

const log = (message) => postMessage({ type: 'log', message });
self.addEventListener('unhandledrejection', (e) => log(`unhandledrejection: ${e.reason?.stack || e.reason}`));
let handler;

async function boot() {
  let t = performance.now();
  const lap = (m) => { const n = performance.now(); log(`${m}（${Math.round(n - t)}ms）`); t = n; };

  // build が書き出した設定（zip のファイル名、webroot のシンボリックリンクなど）
  const config = await (await fetch('/basercms.json', { cache: 'no-cache' })).json();

  const php = new PHP(await loadWebRuntime('8.4', { extensions: ['intl'] }));
  lap('PHP 8.4＋intl を起動');
  // 外部への通信（file_get_contents('https://...') など）はブラウザ版では返ってこないまま止まるので、すぐ失敗させる
  await setPhpIniEntries(php, { allow_url_fopen: '0', default_socket_timeout: '3', memory_limit: '256M' });
  await php.setSpawnHandler(createSpawnHandler((cmd, api) => { api.notifySpawn(); api.stderr(`spawn 未対応: ${cmd.join(' ')}\n`); api.exit(127); }));

  const zip = new Uint8Array(await (await fetch(`/${config.bundle}`)).arrayBuffer());
  lap(`${config.bundle} を取得 ${(zip.length / 1024 / 1024).toFixed(1)}MB`);
  php.mkdir('/app');
  php.writeFile('/tmp/bundle.zip', zip);
  const r = await php.run({ code: `<?php $z = new ZipArchive(); if ($z->open('/tmp/bundle.zip') !== true || !$z->extractTo('/app')) { echo 'NG'; exit; } echo $z->numFiles; $z->close(); unlink('/tmp/bundle.zip');` });
  if (!/^\d+$/.test(r.text)) throw new Error(`zip の展開に失敗: ${r.text}`);
  lap(`zip を展開 ${r.text}ファイル`);

  for (const [name, target] of Object.entries(config.symlinks)) php.symlink(target, `/app/webroot/${name}`);
  // .env の SITE_URL を、いま開いているオリジンに合わせる（絶対 URL のリンクやフォームが外へ出ないように）
  const envPath = '/app/config/.env';
  php.writeFile(envPath, php.readFileAsText(envPath).replace(/^export SITE_URL=.*$/m, `export SITE_URL="${self.location.origin}/"`));

  handler = new PHPRequestHandler({
    php,
    documentRoot: '/app/webroot',
    absoluteUrl: self.location.origin,
    getFileNotFoundAction: () => ({ type: 'internal-redirect', uri: '/index.php' }),
  });
  const first = await handler.request({ url: '/' });
  lap(`トップページを生成（初回） HTTP ${first.httpStatusCode}`);
  return config;
}

onmessage = async (e) => {
  const d = e.data;
  if (d.type === 'boot') {
    try { const config = await boot(); postMessage({ type: 'ready', config: { version: config.version } }); }
    catch (err) { log(`起動に失敗: ${err?.stack || err}`); }
    return;
  }
  if (d.type === 'request') {
    try {
      const { method, url, headers, body } = d.req;
      const r = await handler.request({ method, url, headers, body: body ? new Uint8Array(body) : undefined });
      const out = r.bytes.slice().buffer;
      postMessage({ type: 'response', id: d.id, response: { status: r.httpStatusCode, headers: r.headers, body: out } }, [out]);
    } catch (err) {
      const msg = new TextEncoder().encode(String(err?.stack || err)).buffer;
      postMessage({ type: 'response', id: d.id, response: { status: 500, headers: { 'content-type': ['text/plain; charset=utf-8'] }, body: msg } }, [msg]);
    }
  }
};
