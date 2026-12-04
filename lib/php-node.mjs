// build の中で使う php-wasm（Node 版）
import { loadNodeRuntime, createNodeFsMountHandler } from '@php-wasm/node';
import { PHP } from '@php-wasm/universal';
import { createSpawnHandler } from '@php-wasm/util';

let pid = 1;

/**
 * appDir を /app にマウントした PHP 8.4（intl 付き）を作る。
 * PHP からの別プロセス起動（exec など）は、`php …` と `bin/cake …` だけを新しい php-wasm で実行する。
 */
export async function createPhp(appDir, { log = () => {}, mounts = {} } = {}) {
  const php = new PHP(await loadNodeRuntime('8.4', { extensions: ['intl'], emscriptenOptions: { processId: pid++ } }));
  await php.mount('/app', createNodeFsMountHandler(appDir));
  for (const [vfs, dir] of Object.entries(mounts)) { php.mkdir(vfs); await php.mount(vfs, createNodeFsMountHandler(dir)); }
  await php.setSpawnHandler(createSpawnHandler(async (command, api, opts) => {
    api.notifySpawn();
    let argv = command;
    if (['sh', '/bin/sh', 'bash', '/bin/bash'].includes(argv[0]) && argv[1] === '-c') argv = splitShell(argv[2]);
    argv = argv.filter((a) => !/^\d?>(&\d+)?$/.test(a));
    if (/(^|\/)bin\/cake$/.test(argv[0])) argv = ['php', '/app/bin/cake.php', ...argv.slice(1)];
    if (!/(^|\/)php[0-9.]*$/.test(argv[0])) {
      log(`  （別プロセスの起動は未対応のため飛ばしました: ${argv.join(' ')}）`);
      api.stderr(`spawn 未対応: ${argv[0]}\n`);
      api.exit(127);
      return;
    }
    const child = await createPhp(appDir, { log });
    const res = await child.cli(['php', ...argv.slice(1)], { cwd: opts?.cwd || '/app', env: opts?.env });
    const [o, e, code] = await Promise.all([res.stdoutText, res.stderrText, res.exitCode]);
    if (o) api.stdout(o);
    if (e) api.stderr(e);
    api.exit(code);
  }));
  return php;
}

/** php の CLI を1回実行する（cli() を呼んだ PHP は使い捨て） */
export async function runCli(appDir, args, { log = () => {}, onOutput } = {}) {
  const php = await createPhp(appDir, { log });
  const res = await php.cli(['php', ...args], { cwd: '/app' });
  let out = '';
  const pipe = async (stream) => {
    const dec = new TextDecoder();
    for await (const c of stream) { const s = dec.decode(c, { stream: true }); out += s; onOutput?.(s); }
  };
  await Promise.all([pipe(res.stdout), pipe(res.stderr)]);
  return { code: await res.exitCode, out };
}

/** PHP のコードを実行して出力を返す */
export async function runCode(appDir, code, { mounts } = {}) {
  const php = await createPhp(appDir, { mounts });
  const r = await php.run({ code });
  return r.text;
}

// "sh -c '...'" の中身を素朴に分解する
function splitShell(s) {
  const out = []; const re = /'([^']*)'|"((?:\\.|[^"])*)"|(\S+)/g; let m;
  while ((m = re.exec(s))) out.push(m[1] ?? m[2] ?? m[3]);
  return out;
}
