// serve：dist/ を手元で配信する（静的ファイルを返すだけ。PHP はブラウザの中で動く）
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.css': 'text/css; charset=utf-8', '.wasm': 'application/wasm',
  '.zip': 'application/zip', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
};

/** 配信を始める。ポートが使われていたら、portFixed でなければ次の番号を順に試す（10個まで） */
export function serve(dir, { port, host, log, portFixed = false }) {
  const root = path.resolve(dir);
  if (!fs.existsSync(path.join(root, '__host/index.html'))) throw new Error(`${root} は build の出力ではないようです`);
  const server = http.createServer((req, res) => {
    const urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    let file = path.join(root, urlPath);
    if (!file.startsWith(root)) { res.statusCode = 403; return res.end(); }
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
    // Service Worker がまだ無い初回アクセスでは、どの URL もホストのページへ回す
    if (!fs.existsSync(file)) file = path.join(root, 'index.html');
    res.setHeader('Content-Type', MIME[path.extname(file)] || 'application/octet-stream');
    if (path.basename(file) === 'sw.js' || path.extname(file) === '.html' || path.basename(file) === 'basercms.json') res.setHeader('Cache-Control', 'no-cache');
    fs.createReadStream(file).pipe(res);
  });
  let current = port;
  server.on('error', (e) => {
    if (e.code === 'EADDRINUSE' && !portFixed && current < port + 10) {
      log(`  ${current} 番は使われているので、${current + 1} 番を試します`);
      server.listen(++current, host);
      return;
    }
    const hint = e.code === 'EADDRINUSE' ? `${current} 番は使われています。--port で別の番号を指定してください` : e.message;
    console.error(`\nエラー: 配信を始められませんでした（${hint}）`);
    process.exit(1);
  });
  server.on('listening', () => log(`http://${host === '127.0.0.1' ? 'localhost' : host}:${current}/ で配信しています（止めるときは Ctrl+C）`));
  server.listen(current, host);
  return server;
}
