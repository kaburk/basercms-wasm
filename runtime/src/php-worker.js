// PHP の Worker：php-wasm を起動し、baserCMS 一式を展開してリクエストに答える
import { loadWebRuntime } from '@php-wasm/web';
import { PHP, PHPRequestHandler, setPhpIniEntries } from '@php-wasm/universal';
import { createSpawnHandler } from '@php-wasm/util';

const log = (message) => postMessage({ type: 'log', message });
self.addEventListener('unhandledrejection', (e) => log(`unhandledrejection: ${e.reason?.stack || e.reason}`));
let handler, php, config, booting;

// 再読み込みしても残すもの（ブラウザの保存領域 OPFS に写す）。テーマのファイルや tmp は残さない
const PERSIST = ['db/sqlite', 'webroot/files'];
const STORE = 'basercms-wasm';
let saved = {}; // OPFS に写してある内容の一覧 { 相対パス: [mtime, size] }

// 同じ PHP を同時に使わないよう、リクエストと保存を1本の列に並べる
let chain = Promise.resolve();
const serial = (fn) => (chain = chain.then(fn, fn));

async function boot() {
  let t = performance.now();
  const lap = (m) => { const n = performance.now(); log(`${m}（${Math.round(n - t)}ms）`); t = n; };

  // build が書き出した設定（zip のファイル名、webroot のシンボリックリンクなど）
  config = await (await fetch('/basercms.json', { cache: 'no-cache' })).json();

  php = new PHP(await loadWebRuntime('8.4', { extensions: ['intl'] }));
  lap('PHP 8.4＋intl を起動');
  // 外部への通信（file_get_contents('https://...') など）はブラウザ版では返ってこないまま止まるので、すぐ失敗させる
  await setPhpIniEntries(php, { allow_url_fopen: '0', default_socket_timeout: '3', memory_limit: '256M' });
  await php.setSpawnHandler(createSpawnHandler((cmd, api) => { api.notifySpawn(); api.stderr(`spawn 未対応: ${cmd.join(' ')}\n`); api.exit(127); }));

  // build し直したら必ず新しい zip を読むよう、build した日時を付けて取る（古い zip がキャッシュから使われないように）
  const zip = new Uint8Array(await (await fetch(`/${config.bundle}?v=${encodeURIComponent(config.builtAt ?? '')}`)).arrayBuffer());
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

  await restore();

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

// --- OPFS への保存と復元 ---
async function storeDir(create = false) {
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle(STORE, { create });
}
async function subDir(base, parts, create) {
  let d = base;
  for (const p of parts) d = await d.getDirectoryHandle(p, { create });
  return d;
}
/** いまの MEMFS の中身の一覧（PHP で調べる） */
async function snapshot() {
  const r = await php.run({ code: `<?php clearstatcache(); $out = [];
    foreach (${JSON.stringify(PERSIST)} as $d) { $base = '/app/' . $d; if (!is_dir($base)) continue;
      $it = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($base, FilesystemIterator::SKIP_DOTS));
      foreach ($it as $f) if ($f->isFile()) $out[substr($f->getPathname(), 5)] = [$f->getMTime(), $f->getSize()]; }
    echo json_encode((object)$out);` });
  return JSON.parse(r.text);
}
async function writeOpfs(base, rel, bytes) {
  const parts = rel.split('/'); const name = parts.pop();
  const fh = await (await subDir(base, parts, true)).getFileHandle(name, { create: true });
  const h = await fh.createSyncAccessHandle(); // Worker の中なら Chrome・Firefox・Safari で使える
  try { h.truncate(0); h.write(bytes, { at: 0 }); h.flush(); } finally { h.close(); }
}
async function readOpfs(base, rel) {
  const parts = rel.split('/'); const name = parts.pop();
  const fh = await (await subDir(base, parts, false)).getFileHandle(name);
  return new Uint8Array(await (await fh.getFile()).arrayBuffer());
}

/** 前回の保存があれば、MEMFS に戻す（build が違うとき・読めないときは使わない） */
async function restore() {
  saved = {}; // OPFS にまだ何もない前提（最初の保存で全部を写す）
  let store, state;
  try { store = await storeDir(); state = JSON.parse(new TextDecoder().decode(await readOpfs(store, 'state.json'))); }
  catch { return; } // 保存はまだない
  const discard = async (why) => {
    log(`前回の保存は使いません（${why}）。初期状態で始めます`);
    try { await (await navigator.storage.getDirectory()).removeEntry(STORE, { recursive: true }); } catch {}
  };
  if (state.builtAt !== config.builtAt) return discard('別の build のもの');
  // 先に全部読んでから入れ替える（途中で読めなくても、MEMFS は初期状態のまま）
  const files = {};
  try {
    const data = await subDir(store, ['data'], false);
    for (const rel of Object.keys(state.files)) files[rel] = await readOpfs(data, rel);
  } catch (err) { return discard(`読み込めないファイルがある: ${err?.name || err}`); }
  for (const d of PERSIST) if (php.isDir(`/app/${d}`)) php.rmdir(`/app/${d}`, { recursive: true });
  for (const d of PERSIST) php.mkdir(`/app/${d}`);
  for (const [rel, bytes] of Object.entries(files)) {
    php.mkdir(`/app/${rel.split('/').slice(0, -1).join('/')}`);
    php.writeFile(`/app/${rel}`, bytes);
  }
  saved = await snapshot(); // mtime は書き戻した時刻になるので、取り直す
  log(`前回の保存を戻しました（${Object.keys(files).length}ファイル、${state.savedAt}）`);
}

/** 変わったファイルだけ OPFS に写す。SQLite の DB は mtime が秒単位なので毎回写す */
async function persist() {
  const now = await snapshot();
  const store = await storeDir(true);
  const data = await subDir(store, ['data'], true);
  let n = 0;
  for (const [rel, st] of Object.entries(now)) {
    const old = saved[rel];
    if (old && old[0] === st[0] && old[1] === st[1] && !rel.endsWith('.db')) continue;
    await writeOpfs(data, rel, php.readFileAsBuffer(`/app/${rel}`)); n++;
  }
  for (const rel of Object.keys(saved)) {
    if (now[rel]) continue;
    const parts = rel.split('/'); const name = parts.pop();
    try { await (await subDir(data, parts, false)).removeEntry(name); n++; } catch {}
  }
  await writeOpfs(store, 'state.json', new TextEncoder().encode(JSON.stringify({ builtAt: config.builtAt, savedAt: new Date().toISOString(), files: now })));
  saved = now;
  return n;
}

onmessage = async (e) => {
  const d = e.data;
  if (d.type === 'boot') {
    booting = boot();
    try { const config = await booting; postMessage({ type: 'ready', config: { version: config.version } }); }
    catch (err) { log(`起動に失敗: ${err?.message ?? err}\n${err?.stack ?? ''}`); }
    return;
  }
  if (d.type === 'reset') {
    // 保存を消す（ホストのページが再読み込みして初期状態に戻す）
    await serial(async () => { try { await (await navigator.storage.getDirectory()).removeEntry(STORE, { recursive: true }); } catch {} });
    postMessage({ type: 'reset-done' });
    return;
  }
  if (d.type === 'request') {
    serial(async () => {
      try {
        const { method, url, headers, body } = d.req;
        if (!handler) { log(`起動前にリクエストが届きました: ${d.req.url}`); await booting; }
        const r = await handler.request({ method, url, headers, body: body ? new Uint8Array(body) : undefined });
        const out = r.bytes.slice().buffer;
        postMessage({ type: 'response', id: d.id, response: { status: r.httpStatusCode, headers: r.headers, body: out } }, [out]);
        if (!['GET', 'HEAD'].includes((method || 'GET').toUpperCase())) {
          try { const n = await persist(); if (n) log(`保存しました（${n}ファイル）`); }
          catch (err) { log(`保存に失敗: ${err?.message || err}`); }
        }
      } catch (err) {
        const msg = new TextEncoder().encode(`${err?.name ?? 'Error'}: ${err?.message ?? err}\n${err?.stack ?? ''}`).buffer; // WebKit の stack にはメッセージが入らない
        postMessage({ type: 'response', id: d.id, response: { status: 500, headers: { 'content-type': ['text/plain; charset=utf-8'] }, body: msg } }, [msg]);
      }
    });
  }
};
