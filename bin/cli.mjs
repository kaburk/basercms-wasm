#!/usr/bin/env node
// basercms-wasm：baserCMS 5 の公式配布 zip から、ブラウザだけで動く baserCMS を作る
import { parseArgs } from 'node:util';
import { build } from '../lib/build.mjs';
import { serve } from '../lib/serve.mjs';

const HELP = `使い方:
  basercms-wasm build <元の zip> [オプション]   ブラウザだけで動く baserCMS を dist/ に書き出す
  basercms-wasm serve [dist] [--port <番号>]   書き出したものを手元で配信する（既定は 8091。使われていたら次の番号）

元の zip の指定:
  latest                  公式の最新版をダウンロードして使う
  5.4.3                   公式の指定した版をダウンロードして使う
  https://…/xxx.zip       URL からダウンロードして使う
  basercms-5.4.3.zip      手元の zip を使う

build のオプション:
  --out <dir>             書き出し先（既定: dist）
  --work <dir>            作業用フォルダ（既定: .basercms-wasm）
  --admin-email <email>   管理者のメールアドレス（既定: admin@example.com）
  --admin-password <pw>   管理者のパスワード（既定: 作って <work>/credentials.txt に保存）
  --site-name <name>      サイト名（既定: baserCMS on WebAssembly）
  --composer <path>       composer コマンド（既定: composer）
  --serve                 書き出したあとそのまま配信する
  --verbose               composer とインストーラの出力を表示する

必要なもの: Node.js 20 以上、Composer（公式 zip には vendor が入っていないため）

例: basercms-wasm build latest --serve`;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    out: { type: 'string', default: 'dist' },
    work: { type: 'string', default: '.basercms-wasm' },
    'admin-email': { type: 'string', default: 'admin@example.com' },
    'admin-password': { type: 'string' },
    'site-name': { type: 'string', default: 'baserCMS on WebAssembly' },
    composer: { type: 'string' },
    serve: { type: 'boolean', default: false },
    port: { type: 'string' },
    host: { type: 'string', default: '127.0.0.1' },
    verbose: { type: 'boolean', default: false },
    help: { type: 'boolean', short: 'h', default: false },
  },
});

const log = (m) => console.log(m);
// --port を指定しなかったときは 8091 から空いている番号を探す。指定したときはその番号だけを使う
const serveOpts = () => ({ port: Number(values.port ?? 8091), portFixed: values.port !== undefined, host: values.host, log });
const [command, arg] = positionals;

try {
  if (values.help || !command) { console.log(HELP); process.exit(values.help ? 0 : 1); }
  if (command === 'build') {
    const r = await build(arg, {
      out: values.out, work: values.work, adminEmail: values['admin-email'], adminPassword: values['admin-password'],
      siteName: values['site-name'], composer: values.composer, verbose: values.verbose, log,
    });
    log('');
    log(`できました: ${r.outDir}（baserCMS ${r.version ?? ''}）`);
    log(`管理者のアカウント: ${r.credPath}`);
    if (!values.serve) log(`手元で試すときは、同じコマンドの build を serve ${values.out} に変えて実行してください（例: basercms-wasm serve ${values.out}）`);
    if (values.serve) serve(r.outDir, serveOpts());
    else process.exit(0); // php-wasm のインスタンスが残ってプロセスが終わらないため
  } else if (command === 'serve') {
    serve(arg || values.out, serveOpts());
  } else {
    console.error(`知らないコマンドです: ${command}\n\n${HELP}`);
    process.exit(1);
  }
} catch (e) {
  console.error(`\nエラー: ${e.message}`);
  if (values.verbose) console.error(e.stack);
  process.exit(1);
}
