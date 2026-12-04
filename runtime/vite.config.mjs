// ブラウザ側の実行環境を runtime-dist/ に組み立てる（npm run build:runtime）
import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { slimIcu } from './scripts/slim-icu.mjs';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
// PHP は 8.4 だけ同梱する。ほかの版のパッケージは空のモジュールに置き換えて、wasm が出力に入らないようにする
const otherVersions = ['5-2', '7-4', '8-0', '8-1', '8-2', '8-3', '8-5'];

// ICU データ（約31MB）を、日本語・英語と共通のデータだけにした軽いもの（約9MB）に差し替える
function slimIcuPlugin() {
  const out = here('.generated/icu.dat');
  return {
    name: 'basercms-wasm:slim-icu',
    enforce: 'pre',
    buildStart() {
      const src = path.join(path.dirname(createRequire(import.meta.url).resolve('@php-wasm/web')), 'shared/icu.dat');
      if (fs.existsSync(out) && fs.statSync(out).mtimeMs >= fs.statSync(src).mtimeMs) return;
      const { out: bytes, before, after } = slimIcu(src);
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.writeFileSync(out, bytes);
      this.info?.(`icu.dat: ${before}項目 → ${after}項目（${(bytes.length / 1048576).toFixed(1)}MB）`);
    },
    resolveId(source, importer) {
      if (source === './shared/icu.dat' && importer?.includes('@php-wasm/web')) return out;
    },
  };
}

export default defineConfig({
  root: here('.'),
  base: '/',
  publicDir: here('public'),
  resolve: {
    alias: Object.fromEntries(otherVersions.map((v) => [`@php-wasm/web-${v}`, here('src/unsupported-php.js')])),
  },
  optimizeDeps: { exclude: ['@php-wasm/web', '@php-wasm/universal', '@php-wasm/util'], include: ['ini'] },
  worker: {
    format: 'es',
    plugins: () => [slimIcuPlugin()], // PHP は Worker の中で読み込むので、Worker の組み立てにも入れる
    // Worker は1つのファイルにまとめる。分けると、部品のファイルが Worker の入口を読み込み直し、
    // WebKit（Safari）ではそれが2つ目の Worker として動いて、リクエストの受け口を上書きしてしまう
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
  assetsInclude: ['**/*.dat', '**/*.so'],
  server: { host: '127.0.0.1', port: 8091, strictPort: true },
  build: {
    outDir: here('../runtime-dist'),
    emptyOutDir: true,
    assetsDir: '__host/assets',
    target: 'es2022',
    rollupOptions: { input: { index: here('index.html'), host: here('__host/index.html') } },
  },
});
