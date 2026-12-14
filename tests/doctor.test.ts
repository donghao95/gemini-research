import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, delimiter, dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { appUrl, isGeminiPage, signedOut } from '../src/connect.ts';
import { findExecutable, runDoctor, supportedNode } from '../src/doctor.ts';

async function temporaryDirectory(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), '.doctor-'));
  t.after(() => rm(directory, { recursive: true }));
  return directory;
}

test('按语义版本判断 Node.js 20.19.0 下限', () => {
  for (const version of ['19.99.99', '20.9.0', '20.18.99', '20.19.0-rc.1', '20.19', 'invalid'])
    assert.equal(supportedNode(version), false, version);
  for (const version of ['20.19.0', '20.19.0+build', '20.19.1', '20.20.0', '21.0.0', '24.18.0'])
    assert.equal(supportedNode(version), true, version);
});

test('无配置使用默认值，缺少令牌时 CLI 以退出码 1 输出完整 JSON', async t => {
  const home = await temporaryDirectory(t);
  const result = spawnSync(process.execPath, [fileURLToPath(new URL('../dist/cli.js', import.meta.url)), 'doctor'], {
    env: { ...process.env, HOME: home, USERPROFILE: home }, encoding: 'utf8',
  });
  assert.equal(result.status, 1);
  assert.equal(result.stderr, '');
  const report = JSON.parse(result.stdout);
  const dir = join(home, '.config', 'gemini-research');
  assert.deepEqual(report.checks.config, { ok: true, details: { path: join(dir, 'config.json'), using_defaults: true } });
  assert.deepEqual(report.checks.extension_token, { ok: false, details: { path: join(dir, 'extension-token'), present: false } });
  assert.equal(report.ok, false);
  const action = report.issues.at(-1).user_action;
  for (const term of ['Microsoft Playwright Extension', 'mmlmfjhmonkocbjadbfplnigmagldckm', 'PLAYWRIGHT_MCP_EXTENSION_TOKEN', '~/.config/gemini-research/extension-token'])
    assert.ok(action.includes(term));
});

test('JSON 和字段错误包含配置路径，跳过 Chrome 并独立检查空令牌', async t => {
  const dir = await temporaryDirectory(t);
  const path = join(dir, 'config.json');
  await writeFile(join(dir, 'extension-token'), ' \n');
  for (const contents of ['{', '{"connect_timeout":0}', '{"unknown_key":true}']) {
    await writeFile(path, contents);
    const report = await runDoctor(dir);
    assert.deepEqual(report.issues.map(issue => issue.step), ['config', 'extension_token']);
    assert.ok(report.checks.config.error!.includes(path));
    if (contents !== '{')
      assert.ok(report.checks.config.error!.includes(Object.keys(JSON.parse(contents))[0]));
    for (const key of ['chrome_executable', 'extension_connection', 'gemini_session'] as const)
      assert.deepEqual(report.checks[key], { ok: null, skipped: true });
  }
});

test('按 PATH 查找可执行文件，目录及没有执行权限的文件不可用', async t => {
  const dir = await temporaryDirectory(t);
  const name = basename(process.execPath);
  const path = [dir, dirname(process.execPath)].join(delimiter);
  assert.equal(await findExecutable(name, path), process.execPath);
  assert.equal(await findExecutable(dir), undefined);
  assert.equal(await findExecutable('./' + name, path), undefined);
  if (process.platform !== 'win32') {
    const file = join(dir, name);
    await writeFile(file, '');
    await chmod(file, 0o600);
    assert.equal(await findExecutable(file), undefined);
    assert.equal(await findExecutable(name, path), process.execPath);
  }
});

test('缺少 Chrome 时不连接，扩展连接失败时跳过登录检查且不泄露令牌', async t => {
  const dir = await temporaryDirectory(t);
  const missing = join(dir, 'missing-chrome');
  const path = join(dir, 'config.json');
  const token = 'synthetic-test-value';
  await writeFile(join(dir, 'extension-token'), token);
  await writeFile(path, JSON.stringify({ chrome_executable: missing }));
  const connect = t.mock.fn(async () => { throw new Error(token); });
  const local = await runDoctor(dir, connect);
  assert.equal(connect.mock.callCount(), 0);
  assert.deepEqual(local.issues.map(issue => issue.step), ['chrome_executable']);
  assert.ok(local.issues[0].summary.includes(missing));
  assert.deepEqual(local.checks.extension_connection, { ok: null, skipped: true });
  await writeFile(path, JSON.stringify({ chrome_executable: process.execPath }));
  const failed = await runDoctor(dir, connect);
  assert.equal(connect.mock.callCount(), 1);
  assert.deepEqual(failed.issues.map(issue => issue.step), ['extension_connection']);
  assert.deepEqual(failed.checks.gemini_session, { ok: null, skipped: true });
  assert.equal(JSON.stringify([local, failed]).includes(token), false);
  const signedOutReport = await runDoctor(dir, async () => ({ ok: false, details: { signed_in: false, url: appUrl } }));
  assert.equal(signedOutReport.checks.extension_connection.ok, true);
  assert.deepEqual(signedOutReport.issues.map(issue => issue.step), ['gemini_session']);
  assert.ok(signedOutReport.next_step?.includes(appUrl));
  const success = await runDoctor(dir, async () => ({ ok: true, details: { signed_in: true } }));
  assert.equal(success.ok, true);
  assert.deepEqual(success.issues, []);
  assert.equal(success.next_step, null);
});

test('识别登录跳转、登录入口和账号链接，访客模式选择器不能证明已登录', () => {
  assert.equal(isGeminiPage('https://accounts.google.com/ServiceLogin'), false);
  assert.equal(isGeminiPage('https://gemini.google.com/application'), false);
  assert.equal(isGeminiPage(appUrl + '/abc'), true);
  const visitor = { signIn: true, accountLink: false, modelPicker: false };
  assert.equal(signedOut(visitor), true);
  assert.equal(signedOut({ ...visitor, modelPicker: true }), false);
  assert.equal(signedOut({ ...visitor, modelPicker: true }, true), true);
  assert.equal(signedOut({ ...visitor, accountLink: true }, true), false);
  assert.equal(signedOut({ ...visitor, signIn: false }), false);
});
