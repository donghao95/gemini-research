import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { tokenAction } from '../src/config.ts';

async function isolatedCli(t: TestContext, entry: string) {
  const home = await mkdtemp(join(tmpdir(), 'cli-'));
  t.after(() => rm(home, { recursive: true }));
  const env = { ...process.env, HOME: home, USERPROFILE: home };
  function run(expectedExit: number, ...args: string[]) {
    const result = spawnSync(process.execPath, [entry, ...args], { env, encoding: 'utf8' });
    assert.equal(result.status, expectedExit, args.join(' ') + '\n' + result.stderr + result.stdout);
    assert.equal(result.stderr, '');
    return result.stdout;
  }
  return { run, directory: join(home, '.config', 'gemini-research') };
}

for (const entry of ['src/cli.ts', 'dist/cli.js']) {
  test(`${entry} 的帮助只列出全部 11 个 CLI 命令`, async t => {
    const { run } = await isolatedCli(t, entry);
    const help = run(0, '--help');
    assert.deepEqual(Array.from(help.matchAll(/^  gemini-research (\S+)/gm), match => match[1]), [
      'doctor', 'ask', 'send', 'status', 'wait', 'reply', 'list', 'delete', 'close', 'screenshot', 'probe',
    ]);
    assert.equal(run(0, 'status', '--help'), 'Usage: gemini-research status <id>\n');
  });

  test(`${entry} 的 doctor 缺少令牌时返回完整报告，配置错误时跳过浏览器检查`, async t => {
    const { run, directory } = await isolatedCli(t, entry);
    await mkdir(directory, { recursive: true });
    const path = join(directory, 'config.json');
    // 用已知的可执行文件隔离各平台的 Chrome 安装差异。缺少令牌时不会启动它。
    await writeFile(path, JSON.stringify({ chrome_executable: process.execPath }));
    const skipped = { ok: null, skipped: true };
    assert.deepEqual(JSON.parse(run(1, 'doctor')), {
      ok: false,
      checks: {
        node: { ok: true, details: { version: process.versions.node } },
        config: { ok: true, details: { path, using_defaults: false } },
        chrome_executable: { ok: true, details: { path: process.execPath } },
        extension_token: { ok: false, details: { path: join(directory, 'extension-token'), present: false } },
        extension_connection: skipped,
        gemini_session: skipped,
      },
      issues: [{
        step: 'extension_token', summary: 'Extension token is missing, empty or unreadable.', user_action: tokenAction,
      }],
      next_step: tokenAction,
    });

    await writeFile(path, '{"page_timeout":0}');
    const invalid = JSON.parse(run(1, 'doctor'));
    assert.equal(invalid.checks.config.ok, false);
    assert.match(invalid.checks.config.error, /page_timeout/);
    assert.deepEqual(invalid.checks.chrome_executable, skipped);
    assert.deepEqual(invalid.issues.map((issue: { step: string }) => issue.step), ['config', 'extension_token']);
    assert.equal(invalid.next_step, invalid.issues[0].user_action);
  });

  test(`${entry} 在连接浏览器前拒绝非法参数`, async t => {
    const { run } = await isolatedCli(t, entry);
    for (const [args, expected] of [
      [['status', '../bad'], /Conversation ID may contain/],
      [['delete', '../bad'], /Conversation ID may contain/],
      [['wait', 'abc', '--interval', '0'], /interval/],
      [['ask', '问题', '--mode', 'invalid'], /mode/],
      [['ask', '问题', '--model', 'Unknown'], /model/],
      [['ask', '问题', '--thinking', 'max'], /thinking/],
      [['ask'], /exactly one/],
      [['ask', '问题', '--file', 'prompt.md'], /exactly one/],
      [['send', 'abc', '追问', '--file', 'prompt.md'], /exactly one/],
      [['ask', '   '], /Prompt must not be blank/],
      [['doctor', 'extra'], /Run gemini-research doctor --help/],
      [['unknown'], /Run gemini-research --help/],
    ] as const) {
      const result = JSON.parse(run(1, ...args));
      assert.match(result.error, expected, args.join(' '));
    }
  });
}
