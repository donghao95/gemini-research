import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import type { AskDiagnostics } from '../src/ask-diagnostics.ts';
import type { Tabs } from '../src/connect.ts';

// 配置在模块加载时读取主目录，先隔离当前测试进程。
const home = await mkdtemp(join(tmpdir(), 'ask-'));
after(() => rm(home, { recursive: true }));
process.env.HOME = process.env.USERPROFILE = home;
const {
  AskConversationTimeout, AskSelectionError, formatAskDiagnostics, formatAskFailure, reportAskFailure,
} = await import('../src/ask-diagnostics.ts');

const directory = join(home, '.config', 'gemini-research', 'runtime', 'diagnostics');

test('没有工作标签时仍把失败现场写入用户运行目录', async () => {
  const tabs = { workTabState: () => null } as unknown as Tabs;
  const failure = await reportAskFailure(tabs, new Error('测试失败'));
  const [name] = await readdir(directory);
  assert.match(name, /-ask\.json$/);
  const path = join(directory, name);
  assert.ok(failure.message.endsWith(`Diagnostics: ${path}`));
  assert.equal(JSON.parse(await readFile(path, 'utf8')).error, '测试失败');
});

const diagnostics = {
  time: '2026-12-02T00:00:00.000Z',
  url: 'https://gemini.google.com/app',
  page: {
    visibilityState: 'hidden',
    hasFocus: false,
    wasDiscarded: null,
    performance_now_ms: 1234.56,
    model_picker_name: '已选模型：Hydrogen 高',
    send_visible: true,
    send_disabled: false,
    editor_characters: 12,
  },
  page_error: null,
  tab: { age_seconds: 1800.125, since_previous_use_seconds: 90.52 },
  screenshot_path: null,
  screenshot_error: '页面已关闭',
} satisfies AskDiagnostics;

test('现场文字包含页面状态、标签时间、控件状态和截图失败原因', () => {
  assert.equal(formatAskDiagnostics(diagnostics), [
    'URL: https://gemini.google.com/app',
    'Page visibility=hidden, focus=false, discarded=null, age=1234.6ms',
    'Work tab age=1800.1s, since previous use=90.5s',
    'modelPicker=已选模型：Hydrogen 高, send visible=true, disabled=false, editor characters=12',
    'Screenshot failed: 页面已关闭',
  ].join('\n'));
});

test('页面无法读取时保留读取失败原因和截图路径', () => {
  const path = join(directory, '现场-ask.png');
  assert.equal(formatAskDiagnostics({
    ...diagnostics, page: null, page_error: '页面未响应', tab: null,
    screenshot_path: path, screenshot_error: null,
  }), [
    'URL: https://gemini.google.com/app',
    'Page read failed: 页面未响应',
    'Work tab age=unknown, since previous use=unknown',
    `Screenshot: ${path}`,
  ].join('\n'));
});

test('选项回读失败显示实际选中的值或未知', () => {
  const model = new AskSelectionError('model', 'Neon', new Error('超时'));
  const thinking = new AskSelectionError('thinking level', 'low', new Error('超时'));
  assert.equal(formatAskFailure(model, diagnostics), 'modelPicker at https://gemini.google.com/app: expected model Neon, found Hydrogen 高.');
  assert.equal(formatAskFailure(thinking, diagnostics), 'modelPicker at https://gemini.google.com/app: expected thinking level low, found Hydrogen 高.');
  assert.equal(formatAskFailure(thinking, { ...diagnostics, page: null }), 'modelPicker at https://gemini.google.com/app: expected thinking level low, found unknown.');
});

test('等待对话 ID 超时统一提示先查最近对话', () => {
  const error = new AskConversationTimeout('等待对话 ID 失败');
  const expected = 'The prompt may have been sent without a conversation ID. Check gemini-research list before resending. URL: https://gemini.google.com/app';
  assert.equal(formatAskFailure(error, diagnostics), expected);
  assert.equal(formatAskFailure(error, {
    ...diagnostics, page: { ...diagnostics.page, editor_characters: 0 },
  }), expected);
  assert.equal(formatAskFailure(error, { ...diagnostics, page: null }), expected);
  assert.equal(formatAskFailure(new Error('写入历史失败'), diagnostics), '写入历史失败');
});

test('中英文选择器都能提取带等级和不带等级的模型名', () => {
  const error = new AskSelectionError('model', 'Hydrogen', new Error('timeout'));
  for (const [model_picker_name, actual] of [
    ['已选模型：Neon', 'Neon'],
    ['已选模型：Neon 高', 'Neon 高'],
    ['Open mode picker, currently Neon', 'Neon'],
    ['Open mode picker, currently Carbon Medium', 'Carbon Medium'],
    ['Open mode picker, currently Neon High', 'Neon High'],
  ]) {
    assert.equal(formatAskFailure(error, {
      ...diagnostics, page: { ...diagnostics.page, model_picker_name },
    }), `modelPicker at ${diagnostics.url}: expected model Hydrogen, found ${actual}.`);
  }
});
