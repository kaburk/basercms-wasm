// build に渡された「元の zip」を、手元のファイルのパスにする
// - 手元の zip:            basercms-5.4.3.zip
// - URL:                   https://example.com/basercms-5.4.3.zip
// - 公式リリースの版:      5.4.3 / latest（GitHub の baserproject/basercms のリリースから取ってくる）
import fs from 'node:fs';
import path from 'node:path';

const REPO = 'baserproject/basercms';

export async function resolveSource(source, workDir, log) {
  if (!source) throw new Error('元の zip を指定してください（ファイル・URL・版。例: latest）');
  if (fs.existsSync(source)) return path.resolve(source);

  let url = source;
  if (/^(latest|\d+\.\d+\.\d+)$/.test(source)) {
    const version = source === 'latest' ? await latestVersion() : source;
    url = `https://github.com/${REPO}/releases/download/${version}/basercms-${version}.zip`;
    log(`  baserCMS ${version} の公式配布 zip を使います`);
  } else if (!/^https?:\/\//.test(source)) {
    throw new Error(`zip が見つかりません: ${source}（ファイルのパス・URL・版（例: 5.4.3、latest）のどれかを指定してください）`);
  }

  const dir = path.join(workDir, 'downloads');
  fs.mkdirSync(dir, { recursive: true });
  const name = decodeURIComponent(new URL(url).pathname.split('/').pop() || 'basercms.zip').replace(/[^\w.-]/g, '_');
  const file = path.join(dir, name.endsWith('.zip') ? name : `${name}.zip`);
  // 版を指定したときは、前に取ってきたものを使い回す（URL のときは毎回取ってくる）
  if (url !== source && fs.existsSync(file) && isZip(file)) {
    log(`  前に取ってきた zip を使います: ${file}`);
    return file;
  }

  log(`  ダウンロード: ${url}`);
  const res = await fetch(url, { redirect: 'follow', headers: { 'User-Agent': 'basercms-wasm' } });
  if (!res.ok) throw new Error(`ダウンロードに失敗しました（HTTP ${res.status}）: ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const tmp = `${file}.part`;
  fs.writeFileSync(tmp, buf);
  if (!isZip(tmp)) { fs.rmSync(tmp, { force: true }); throw new Error(`zip ではないファイルが返ってきました: ${url}`); }
  fs.renameSync(tmp, file);
  log(`  保存しました: ${file}（${(buf.length / 1024 / 1024).toFixed(1)}MB）`);
  return file;
}

async function latestVersion() {
  const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'basercms-wasm' },
  });
  if (!res.ok) throw new Error(`最新版を調べられませんでした（GitHub API: HTTP ${res.status}）。版を直接指定してください（例: 5.4.3）`);
  const tag = (await res.json()).tag_name;
  if (!/^\d+\.\d+\.\d+$/.test(tag ?? '')) throw new Error(`最新版の版番号を読み取れませんでした: ${tag}`);
  return tag;
}

function isZip(file) {
  const fd = fs.openSync(file, 'r');
  const head = Buffer.alloc(4);
  fs.readSync(fd, head, 0, 4, 0);
  fs.closeSync(fd);
  return head.toString('binary') === 'PK\x03\x04';
}
