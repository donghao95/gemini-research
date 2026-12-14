import assert from 'node:assert/strict';
import { fork, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ipcEndpoint } from '../src/daemon.ts';

test('Windows 命名管道按运行目录区分，macOS 和 Linux 使用套接字文件', () => {
  const dir = '/user/.config/gemini-research/runtime';
  assert.ok(ipcEndpoint(dir, 'win32').startsWith('\\\\.\\pipe\\gemini-research-'));
  assert.notEqual(ipcEndpoint(dir, 'win32'), ipcEndpoint('/other/.config/gemini-research/runtime', 'win32'));
  for (const platform of ['darwin', 'linux'] as const)
    assert.equal(ipcEndpoint(dir, platform), join(dir, 'browser.sock'));
});

test('close 只关闭当前用户的进程，等待响应后退出，进程不存在时不启动新进程', async t => {
  // 用短相对路径，避免仓库路径过长超出 Unix 套接字长度限制。
  const home = await mkdtemp('.d-');
  t.after(() => rm(home, { recursive: true }));
  const environment = (dir: string) => ({ ...process.env, HOME: dir, USERPROFILE: resolve(dir) });
  const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
  const close = (dir = home) => {
    const result = spawnSync(process.execPath, [cli, 'close'], { env: environment(dir), encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr + result.stdout);
    return JSON.parse(result.stdout);
  };
  assert.deepEqual(close(), { closed: false, already_stopped: true });
  const dir = join(home, '.config/gemini-research');
  await mkdir(join(dir, 'runtime'), { recursive: true });
  await writeFile(join(dir, 'extension-token'), 'synthetic-test-value');
  const daemon = fork(cli, ['--serve'], { env: environment(home), timeout: 10000 });
  const exited = once(daemon, 'exit');
  const [message] = await once(daemon, 'message');
  daemon.disconnect();
  assert.deepEqual(message, { ready: true });
  assert.deepEqual(close(join(home, 'other')), { closed: false, already_stopped: true });
  assert.deepEqual(close(), { closed: true });
  assert.deepEqual(await exited, [0, null]);
  assert.deepEqual(close(), { closed: false, already_stopped: true });
});
