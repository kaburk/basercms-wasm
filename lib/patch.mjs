// php-wasm で動かすための補正を、展開した baserCMS に当てる（何度当てても同じ結果になるようにする）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const overlayDir = fileURLToPath(new URL('../overlay', import.meta.url));
const MARK = 'basercms-wasm';

export function applyPatches(appDir) {
  const done = [];

  // 1. 翻訳フォーマッタ：php-wasm の intl は MessageFormatter を呼ぶと落ちるため、簡易版に差し替える
  copyDir(overlayDir, appDir);
  const bootstrap = path.join(appDir, 'config/bootstrap.php');
  let s = fs.readFileSync(bootstrap, 'utf8');
  if (!s.includes(MARK)) {
    s += `
/*
 * ${MARK}: php-wasm（Emscripten）では intl の MessageFormatter が使えないため、簡易フォーマッタに差し替える
 */
if (php_uname('s') === 'Emscripten') {
    \\Cake\\I18n\\I18n::translators()->getFormatters()->set('default', \\App\\I18n\\WasmMessageFormatter::class);
}
`;
    fs.writeFileSync(bootstrap, s);
  }
  done.push('翻訳フォーマッタの差し替え（config/bootstrap.php、src/I18n/WasmMessageFormatter.php）');

  // 2. PHP_SELF：php-wasm は内部リダイレクト時に元の URL のまま渡すため、CakePHP がベース URL を誤って推測する
  const index = path.join(appDir, 'webroot/index.php');
  s = fs.readFileSync(index, 'utf8');
  if (!s.includes(MARK)) {
    const fix = `// ${MARK}: php-wasm は内部リダイレクト時に PHP_SELF を元の URL のまま渡すため、ベース URL の推測がずれる
if (php_uname('s') === 'Emscripten') {
    $_SERVER['PHP_SELF'] = $_SERVER['SCRIPT_NAME'];
}
`;
    s = s.replace(/^<\?php[^\n]*\n/, (m) => m + fix);
    if (!s.includes(MARK)) throw new Error('webroot/index.php の先頭に <?php が見つかりません');
    fs.writeFileSync(index, s);
  }
  done.push('PHP_SELF の補正（webroot/index.php）');
  return done;
}

/** config/.env の値を書き換える（無い行は足す） */
export function setEnv(appDir, values) {
  const envPath = path.join(appDir, 'config/.env');
  if (!fs.existsSync(envPath)) fs.copyFileSync(path.join(appDir, 'config/.env.example'), envPath);
  let s = fs.readFileSync(envPath, 'utf8');
  for (const [k, v] of Object.entries(values)) {
    const line = `export ${k}="${v}"`;
    const re = new RegExp(`^export ${k}=.*$`, 'm');
    s = re.test(s) ? s.replace(re, line) : `${s.replace(/\n?$/, '\n')}${line}\n`;
  }
  fs.writeFileSync(envPath, s);
}

function copyDir(src, dest) {
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const from = path.join(src, e.name); const to = path.join(dest, e.name);
    if (e.isDirectory()) { fs.mkdirSync(to, { recursive: true }); copyDir(from, to); }
    else fs.copyFileSync(from, to);
  }
}
