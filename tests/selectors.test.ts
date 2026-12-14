import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeAsk } from '../src/actions.ts';
import { commands } from '../src/contracts.ts';
import { dom, labels, pickerSelection } from '../src/selectors.ts';

test('2026-12-14 中英文登录链接与删除对话菜单精确匹配', () => {
  assert.equal(dom.accountLink, 'a[href*="accounts.google.com/SignOutOptions"]');
  assert.equal(dom.signIn, 'a[href*="accounts.google.com/ServiceLogin"]');
  for (const name of ['打开对话操作菜单', '打开对话操作菜单。', 'Open menu for conversation actions', 'Open menu for conversation actions.'])
    assert.match(name, labels.conversationActions);
  assert.doesNotMatch('Open menu for conversation actions!', labels.conversationActions);
  for (const [pattern, zh, en] of [
    [labels.signIn, '登录', 'Sign in'],
    [labels.deleteMenuItem, '删除', 'Delete'],
    [labels.confirmDelete, '删除', 'Delete'],
  ] as const) {
    assert.match(zh, pattern);
    assert.match(en, pattern);
    assert.doesNotMatch(zh + '全部', pattern);
    assert.doesNotMatch(en + ' all', pattern);
  }
});

test('默认提问、任务和调研别名都返回 task，忽略思考等级', () => {
  const parse = (mode?: string) => commands.ask.schema.parse({ prompt: 'test', mode });
  assert.deepEqual(parse(), { prompt: 'test', mode: 'task', model: 'Neon', thinking: 'high' });
  for (const mode of [undefined, 'task', 'research', '任务'])
    assert.deepEqual(normalizeAsk(parse(mode)), { mode: 'task', model: 'Neon', thinking: null });
});

test('对话别名和中英文等级返回标准英文值，保留 Carbon', () => {
  for (const mode of ['chat', '对话']) {
    for (const [zh, en] of [['低', 'low'], ['中', 'medium'], ['高', 'high']]) {
      for (const thinking of [zh, en]) {
        const input = commands.ask.schema.parse({ prompt: 'test', mode, model: 'Carbon', thinking });
        assert.deepEqual(normalizeAsk(input), { mode: 'chat', model: 'Carbon', thinking: en });
      }
    }
  }
});

test('中英文模式、模型、菜单和按钮匹配无障碍名称', () => {
  for (const [key, zh, en] of [
    ['taskMode', '任务', 'Task'], ['chatMode', '对话', 'Chat'],
    ['modelPicker', '打开模式选择器，当前模式为“Neon”', 'Open mode picker, currently Neon'],
    ['thinkingMenu', '思考等级', 'Thinking level'], ['send', '发送', 'Send message'], ['copy', '复制', 'Copy'],
    ['neon', '已选中 Neon', 'Selected Neon'], ['hydrogen', '日常帮助 4 Hydrogen', '4 Hydrogen'],
    ['carbon', '已选中 Carbon', 'Selected Carbon'],
  ] as const) {
    assert.match(zh, labels[key]);
    assert.match(en, labels[key]);
  }
  assert.doesNotMatch('Send', labels.send);
  assert.doesNotMatch('Copy code', labels.copy);
  assert.doesNotMatch('新任务', labels.taskMode);
});

test('中英文等级支持选中前缀和描述，排除相同前缀的其他词', () => {
  for (const [key, zh, en] of [['low', '低', 'Low'], ['medium', '中', 'Medium'], ['high', '高', 'High']] as const) {
    for (const name of [zh, en, '已选中 ' + zh + ' 说明', 'Selected ' + en + ' Description'])
      assert.match(name, labels[key]);
    assert.doesNotMatch(en + 'er', labels[key]);
    assert.doesNotMatch(zh + '级', labels[key]);
  }
});

test('模式选择器按模型和等级回读，低等级不显示后缀', () => {
  for (const model of ['Neon', 'Hydrogen', 'Carbon'] as const) {
    for (const [level, zh, en] of [['low', '', ''], ['medium', ' 中', ' Medium'], ['high', ' 高', ' High']] as const) {
      for (const name of [`打开模式选择器，当前模式为“${model}${zh}”`, `Open mode picker, currently ${model}${en}`]) {
        assert.match(name, pickerSelection(model));
        assert.match(name, pickerSelection(model, level));
        assert.doesNotMatch(name, pickerSelection(model, level === 'low' ? 'high' : 'low'));
        assert.doesNotMatch(name, pickerSelection(model === 'Neon' ? 'Carbon' : 'Neon'));
      }
    }
  }
});
