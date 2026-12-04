# basercms-wasm

baserCMS 5 の公式配布 zip から、**ブラウザだけで動く baserCMS** を作るツールです。

PHP は WebAssembly 版（[php-wasm](https://www.npmjs.com/package/@php-wasm/web)）を使い、訪問者のブラウザの中で動きます。できあがった `dist/` は静的ファイルだけなので、Cloudflare Pages・GitHub Pages・ふつうの Web サーバなど、PHP のないところにそのまま置けます。

```bash
npx basercms-wasm build latest --serve
# → 公式の最新版をダウンロードして作り、http://localhost:8091/ で配信
```

> まだ npm には公開していません。今は次のどちらかで使えます。
> ```bash
> npx --allow-git=all github:kaburk/basercms-wasm build latest --serve   # GitHub から
> npx /path/to/basercms-wasm build latest --serve                        # 手元に clone したフォルダから
> ```
> npm 12 からは git からの取得が既定で禁止されているため、GitHub から使うときは `--allow-git=all` が必要です。

> 試作段階です。管理画面で編集した内容（DB とアップロードしたファイル）は、ブラウザの保存領域（OPFS）に保存され、再読み込みしても残ります。保存はブラウザごとで、サーバには送られません。

## 必要なもの
- Node.js 20 以上
- Composer（公式配布 zip には `vendor` が入っていないため、build の中で `composer install` を実行します）
- baserCMS 5 の公式配布 zip。`latest` や版を指定すれば、[GitHub のリリース](https://github.com/baserproject/basercms/releases) から自動で取ってきます

## 使い方
### build
```bash
npx basercms-wasm build <元の zip> [オプション]
```

元の zip は、次のどれかで指定します。

| 指定 | 例 | 内容 |
| --- | --- | --- |
| `latest` | `build latest` | 公式の最新版をダウンロードして使う |
| 版 | `build 5.4.3` | 公式の指定した版をダウンロードして使う |
| URL | `build https://example.com/basercms.zip` | URL からダウンロードして使う |
| ファイル | `build ~/Downloads/basercms-5.4.3.zip` | 手元の zip を使う |

ダウンロードした zip は `<work>/downloads/` に保存し、同じ版を指定したときは使い回します（URL を指定したときは毎回取ってきます）。確かめたのは 5.4.3 だけです。

| オプション | 既定値 | 内容 |
| --- | --- | --- |
| `--out <dir>` | `dist` | 書き出し先 |
| `--work <dir>` | `.basercms-wasm` | 作業用フォルダ |
| `--admin-email <email>` | `admin@example.com` | 管理者のメールアドレス |
| `--admin-password <pw>` | 自動で作る | 管理者のパスワード。作ったものは `<work>/credentials.txt` に保存します |
| `--site-name <name>` | `baserCMS on WebAssembly` | サイト名 |
| `--composer <path>` | `composer` | composer コマンドの場所 |
| `--serve` | | 書き出したあと、そのまま配信する |
| `--verbose` | | composer とインストーラの出力を表示する |

build の中でやっていること：

1. 元の zip を用意して（必要ならダウンロードして）展開する
2. `composer install --no-dev` で baserCMS 本体とコアプラグインを取得する
3. php-wasm で動かすための補正を当てる（下記）
4. php-wasm（Node 版）の上で、SQLite を使ってインストールする
5. 一式を `basercms.zip` にまとめ、ブラウザ側の実行環境と一緒に `dist/` に書き出す

5.4.3 の公式 zip で、composer のキャッシュがある状態なら約15秒です。

### serve
```bash
npx basercms-wasm serve [dist] [--port <番号>]
```
`dist/` を手元で配信します（静的ファイルを返すだけです）。`--port` を付けなければ 8091 番から空いている番号を探します。管理画面は `/baser/admin` です。

### 公開するとき
`dist/` の中身を、静的ファイルを置ける場所にそのまま置きます。条件は次の2つです。

- サイトのルート（`https://example.com/`）に置く（サブディレクトリには未対応）
- HTTPS で配信する（Service Worker を使うため。localhost は HTTP でも動きます）

管理者のパスワードは `dist/` には入りません。ただし、DB（SQLite）は `basercms.zip` に入っていて誰でもダウンロードできます。公開するのはデモや試用など、見られて困らない内容だけにしてください。

## しくみ
```
ブラウザ
├─ /__host/（ホストのページ）
│   └─ Worker：php-wasm（PHP 8.4＋intl）が basercms.zip をメモリに展開して baserCMS を動かす
├─ Service Worker：/__host/ 以外へのリクエストを全部受け取り、ホストのページ経由で PHP に渡す
└─ iframe：baserCMS の画面（サイトのルートで動いているように見える）
```

## php-wasm で動かすための補正
baserCMS 本体（vendor）には手を入れず、次の補正だけを当てています。どれも `php_uname('s') === 'Emscripten'`（php-wasm の上）のときだけ効きます。

| 問題 | 補正 |
| --- | --- |
| php-wasm の intl では `MessageFormatter` を呼ぶと落ちる。CakePHP の翻訳（`__()`）は毎回これを使う | `{0}`・`{name}`・plural・select を置き換えるだけの簡易フォーマッタ（`src/I18n/WasmMessageFormatter.php`）に差し替える（`config/bootstrap.php`） |
| php-wasm は内部リダイレクト時に `PHP_SELF` を元の URL のまま渡すため、CakePHP がベース URL を誤って推測する（`/baser/admin` が `/admin` になる） | `$_SERVER['PHP_SELF'] = $_SERVER['SCRIPT_NAME']`（`webroot/index.php`） |
| 別プロセスの起動（`exec` など）ができない | build 中は `php …`・`bin/cake …` を新しい php-wasm で実行する。JWT 鍵（`openssl` コマンドで作る）は Node で作る |
| ブラウザ版では外部への通信（`file_get_contents('https://…')`）が返ってこないまま止まり、PHP が1本なので後続のリクエストも止まる | `allow_url_fopen=0` ですぐ失敗させる（ダッシュボードの baserCMS ニュースなどは空になる） |
| `SITE_URL` が絶対 URL のリンク・フォームの送信先になる | 起動時に、開いているオリジンへ書き換える |
| Service Worker が返すレスポンスでは、Set-Cookie がブラウザに届かない | セッションの Cookie は php-wasm 側で持ち、ブラウザの Cookie は使わない |
| Service Worker が受け取るリクエストには Referer ヘッダが入らず、baserCMS の API（アップローダーなど）が「同じサイトからの呼び出しではない」として 403 を返す | `request.referrer` を Referer ヘッダとして PHP に渡す（`sw.js`） |

## 編集内容の保存
- GET 以外のリクエスト（保存・削除など）のあと、`db/sqlite/` と `webroot/files/` の変わったファイルを OPFS に写します
- 次に開いたときは、zip を展開したあとに OPFS の内容で置き換えます
- build し直すと（`basercms.json` の `builtAt` が変わると）、前の保存は捨てて初期状態から始めます
- 画面上部の「初期化」で、そのブラウザの保存を消して初期状態に戻せます
- `basercms.zip` は `?v=<builtAt>` を付けて取るので、build し直したあとに古い zip がキャッシュから使われることはありません

## ICU データを軽くする
php-wasm の intl が使う ICU データ（`icu.dat`）は、全言語ぶんで約31MBあります。ブラウザ側の実行環境を組み立てるとき（`npm run build:runtime`）に、次のものだけを残した約9MBの `icu.dat` に差し替えています（`runtime/scripts/slim-icu.mjs`）。

- ロケールのデータは `root`・`en`・`ja` とその地域版だけ（通貨・言語名・地域名・タイムゾーン名・単位・照合順序なども同じ）
- 文字コード変換表は、日本語（Shift_JIS・EUC-JP など）と Windows-1252 だけ。UTF-8・UTF-16・ISO-8859-1・ASCII は ICU に組み込みなので要りません
- それ以外の共通のデータ（正規化・文字の属性・単語の区切りの辞書・タイムゾーン・複数形の規則など）はすべて残す

日本語・英語以外のロケール（例: `de_DE`）で日付や数値を整形すると、`root` の書式になります。

## 制約
- 保存するのは DB とアップロードしたファイルだけです。テーマのファイルの編集などは、再読み込みすると元に戻ります
- ログインの状態は残りません。再読み込みしたら、もう一度ログインしてください
- 同じブラウザで複数のタブを開いて編集すると、あとから保存したほうで上書きされます
- ホストのページを開いている間しか動きません。PHP は1本なので、重い処理があると他のリクエストは待ちます
- 初回の読み込みは約60MB（PHP 本体20MB、intl 6〜8MB、ICU データ9MB、baserCMS 一式23MB。gzip で配信すれば約37MB）です。2回目以降はブラウザのキャッシュが効きます
- メール送信、外部との通信、プラグインやテーマの追加（composer）はできません
- Chrome・Edge は JSPI、Firefox・Safari は Asyncify 版の PHP で動きます。Chrome 156・Firefox 161・WebKit（Safari 27.2 相当。Playwright のもの）で、起動・ログイン・固定ページの保存・再読み込み後の復元・初期化まで確かめています。プライベートウィンドウでは Service Worker が使えないため動きません

## 開発
```bash
npm install
npm run build:runtime   # ブラウザ側の実行環境（runtime/ → runtime-dist/）を組み立てる
node bin/cli.mjs build path/to/basercms-5.x.x.zip
```
`runtime-dist/` は大きいので git には入れていません。`npm install` のとき（GitHub から npx で使うときも）に `prepare` で自動で組み立てます。build を実行したときに無ければ、その場で組み立てます。

## ライセンス
GPL-2.0-or-later（同梱する php-wasm のライセンスに合わせています）。baserCMS は MIT ライセンスです。
