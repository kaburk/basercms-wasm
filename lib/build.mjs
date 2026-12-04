// build：公式配布 zip から、ブラウザだけで動く baserCMS（dist/）を作る
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runCli, runCode } from './php-node.mjs';
import { applyPatches, setEnv } from './patch.mjs';
import { resolveSource } from './source.mjs';

const pkgDir = fileURLToPath(new URL('..', import.meta.url));

// zip に入れないもの（app からの相対パス。末尾 / はフォルダ）
const EXCLUDE = [
  /^\.[^/]+/, // ルート直下の隠しファイル（.htaccess・.oss-scanner など）。config/.env は対象外
  /^(docker|docs|composer)\//, /^(tmp|logs)\/./, /^(package|package-lock)\.json$/, /^[^/]+\.md$/,
  /^db\/(?!sqlite\/[^/]+\.db$)/, // db/ は SQLite のファイルだけ
  /\/\.git\//, /\/node_modules\//, /\.DS_Store$/,
  /^vendor\/.+\/(tests?|Tests|docs?)\//,
];

export async function build(source, opts) {
  const log = opts.log;
  const t0 = Date.now();
  const lap = (m) => log(`${m}（${((Date.now() - t0) / 1000).toFixed(1)}秒）`);
  const workDir = path.resolve(opts.work);
  const zipPath = await resolveSource(source, workDir, log);
  const appDir = path.join(workDir, 'app');
  const outDir = path.resolve(opts.out);
  fs.rmSync(appDir, { recursive: true, force: true });
  fs.mkdirSync(appDir, { recursive: true });

  // 1. 展開（php-wasm の ZipArchive を使うので、unzip コマンドは要らない）
  fs.copyFileSync(zipPath, path.join(appDir, '.source.zip'));
  const extracted = await runCode(appDir, `<?php
    $z = new ZipArchive();
    if ($z->open('/app/.source.zip') !== true) { echo 'NG:open'; exit; }
    $z->extractTo('/app'); echo $z->numFiles; $z->close(); unlink('/app/.source.zip');`);
  if (!/^\d+$/.test(extracted)) throw new Error(`zip の展開に失敗しました: ${extracted}`);
  // 1階層のフォルダに包まれている zip なら、中身を持ち上げる
  const top = fs.readdirSync(appDir).filter((n) => n !== '__MACOSX');
  if (top.length === 1 && fs.statSync(path.join(appDir, top[0])).isDirectory()) {
    const inner = path.join(appDir, top[0]);
    for (const n of fs.readdirSync(inner)) fs.renameSync(path.join(inner, n), path.join(appDir, n));
    fs.rmdirSync(inner);
  }
  if (!fs.existsSync(path.join(appDir, 'composer.json')) || !fs.existsSync(path.join(appDir, 'webroot/index.php'))) {
    throw new Error('baserCMS の配布 zip ではないようです（composer.json・webroot/index.php が見つかりません）');
  }
  lap(`1/6 zip を展開しました（${extracted}ファイル）`);

  // 2. 依存パッケージ（公式 zip には vendor が入っていない）
  if (!fs.existsSync(path.join(appDir, 'vendor/autoload.php'))) {
    const composer = opts.composer || 'composer';
    log(`2/6 ${composer} install を実行します（baserCMS 本体とコアプラグインを取得します）`);
    const r = spawnSync(composer, ['install', '--no-dev', '--no-interaction', '--prefer-dist', '--ignore-platform-reqs', '--no-progress'],
      { cwd: appDir, stdio: opts.verbose ? 'inherit' : 'pipe', encoding: 'utf8' });
    if (r.error?.code === 'ENOENT') throw new Error(`composer が見つかりません。Composer を入れるか、--composer で場所を指定してください`);
    if (r.status !== 0) throw new Error(`composer install に失敗しました\n${r.stderr || ''}`);
  }
  const version = readVersion(appDir);
  lap(`2/6 依存パッケージを用意しました（baserCMS ${version ?? '版不明'}）`);

  // 3. php-wasm 用の補正
  for (const m of applyPatches(appDir)) log(`  - ${m}`);
  setEnv(appDir, { INSTALL_MODE: 'true', DEBUG: 'false', SITE_URL: 'http://localhost/' });
  lap('3/6 php-wasm 用の補正を当てました');

  // 4. インストール（php-wasm の上で、SQLite で）
  const email = opts.adminEmail;
  const password = opts.adminPassword || `Bc${crypto.randomBytes(6).toString('hex')}`;
  fs.mkdirSync(path.join(appDir, 'db/sqlite'), { recursive: true });
  fs.rmSync(path.join(appDir, 'config/install.php'), { force: true });
  const inst = await runCli(appDir, ['/app/bin/cake.php', 'install', 'http://localhost/', email, password, 'basercms',
    '--datasource', 'sqlite', '--sitename', opts.siteName], { log, onOutput: opts.verbose ? (s) => process.stdout.write(s) : undefined });
  if (!fs.existsSync(path.join(appDir, 'config/install.php'))) throw new Error(`インストールに失敗しました\n${inst.out.slice(-3000)}`);
  ensureJwtKeys(appDir);
  setEnv(appDir, { INSTALL_MODE: 'false' });
  lap('4/6 SQLite でインストールしました');

  // 5. 一式を zip にする（webroot のシンボリックリンクは zip で運べないので、一覧にしてブラウザ側で張り直す）
  const symlinks = {};
  for (const e of fs.readdirSync(path.join(appDir, 'webroot'), { withFileTypes: true })) {
    if (!e.isSymbolicLink()) continue;
    const target = fs.readlinkSync(path.join(appDir, 'webroot', e.name));
    if (target.startsWith('/app/') && fs.existsSync(path.join(appDir, target.slice(5)))) symlinks[e.name] = target;
  }
  fs.rmSync(outDir, { recursive: true, force: true });
  copyDir(runtimeDir(log), outDir);
  const files = listFiles(appDir).filter((rel) => !EXCLUDE.some((re) => re.test(rel)));
  fs.writeFileSync(path.join(workDir, 'files.txt'), files.join('\n'));
  const zipped = await runCode(appDir, `<?php
    $z = new ZipArchive();
    if ($z->open('/out/basercms.zip', ZipArchive::CREATE | ZipArchive::OVERWRITE) !== true) { echo 'NG:open'; exit; }
    foreach (['tmp/cache/models', 'tmp/cache/persistent', 'tmp/cache/views', 'tmp/sessions', 'logs'] as $d) $z->addEmptyDir($d);
    foreach (file('/work/files.txt', FILE_IGNORE_NEW_LINES) as $rel) $z->addFile('/app/' . $rel, $rel);
    echo $z->numFiles; $z->close();`, { mounts: { '/out': outDir, '/work': workDir } });
  if (!/^\d+$/.test(zipped)) throw new Error(`zip の作成に失敗しました: ${zipped}`);
  const zipSize = fs.statSync(path.join(outDir, 'basercms.zip')).size;
  lap(`5/6 一式を zip にしました（${zipped}ファイル、${(zipSize / 1024 / 1024).toFixed(1)}MB）`);

  // 6. 設定とアカウント
  fs.writeFileSync(path.join(outDir, 'basercms.json'), JSON.stringify({
    version, bundle: 'basercms.zip', symlinks, builtAt: new Date().toISOString(), tool: readPkg().version,
  }, null, 2));
  const credPath = path.join(workDir, 'credentials.txt');
  fs.writeFileSync(credPath, `admin_email=${email}\nadmin_password=${password}\n`, { mode: 0o600 });
  lap(`6/6 ${outDir} に書き出しました`);
  return { outDir, credPath, email, password, version };
}

/** インストーラは openssl コマンドで JWT 鍵を作るが、php-wasm では動かないので、無ければ Node で作る */
function ensureJwtKeys(appDir) {
  const key = path.join(appDir, 'config/jwt.key'); const pem = path.join(appDir, 'config/jwt.pem');
  if (fs.existsSync(key) && fs.existsSync(pem)) return;
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
  fs.writeFileSync(key, privateKey, { mode: 0o600 });
  fs.writeFileSync(pem, publicKey);
}

/** ブラウザ側の実行環境（runtime-dist）。無ければ組み立てる（git から取ってきた場合） */
function runtimeDir(log) {
  const dir = path.join(pkgDir, 'runtime-dist');
  if (!fs.existsSync(path.join(dir, '__host/index.html'))) {
    log('  ブラウザ側の実行環境を組み立てます（初回のみ）');
    const r = spawnSync('npm', ['run', 'build:runtime'], { cwd: pkgDir, stdio: 'inherit' });
    if (r.status !== 0) throw new Error('ブラウザ側の実行環境の組み立てに失敗しました（npm install で devDependencies を入れてください）');
  }
  return dir;
}

function readVersion(appDir) {
  for (const p of ['vendor/baserproject/baser-core/VERSION.txt', 'plugins/baser-core/VERSION.txt']) {
    const f = path.join(appDir, p);
    if (fs.existsSync(f)) return fs.readFileSync(f, 'utf8').split('\n')[0].trim();
  }
  return null;
}

const readPkg = () => JSON.parse(fs.readFileSync(path.join(pkgDir, 'package.json'), 'utf8'));

function listFiles(root, rel = '') {
  const out = [];
  for (const e of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isSymbolicLink()) continue;
    if (e.isDirectory()) out.push(...listFiles(root, r));
    else out.push(r);
  }
  return out;
}

function copyDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    if (e.name === '.DS_Store') continue;
    const from = path.join(src, e.name); const to = path.join(dest, e.name);
    if (e.isDirectory()) copyDir(from, to); else fs.copyFileSync(from, to);
  }
}
