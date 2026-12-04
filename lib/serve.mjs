// serve：dist/ を手元で配信する（静的ファイルを返すだけ。PHP はブラウザの中で動く）
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.css': 'text/css; charset=utf-8', '.wasm': 'application/wasm',
  '.zip': 'application/zip', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
};

export function serve(dir, { port, host, log }) {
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
  server.listen(port, host, () => log(`http://${host === '127.0.0.1' ? 'localhost' : host}:${port}/ で配信しています（止めるときは Ctrl+C）`));
  return server;
}
