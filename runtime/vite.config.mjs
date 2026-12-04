// ブラウザ側の実行環境を runtime-dist/ に組み立てる（npm run build:runtime）
import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
// PHP は 8.4 だけ同梱する。ほかの版のパッケージは空のモジュールに置き換えて、wasm が出力に入らないようにする
const otherVersions = ['5-2', '7-4', '8-0', '8-1', '8-2', '8-3', '8-5'];

export default defineConfig({
  root: here('.'),
  base: '/',
  publicDir: here('public'),
  resolve: {
    alias: Object.fromEntries(otherVersions.map((v) => [`@php-wasm/web-${v}`, here('src/unsupported-php.js')])),
  },
  optimizeDeps: { exclude: ['@php-wasm/web', '@php-wasm/universal', '@php-wasm/util'], include: ['ini'] },
  worker: { format: 'es' },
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
