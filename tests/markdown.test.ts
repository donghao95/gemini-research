import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { toMarkdown } from '../src/markdown.ts';

test('把 Gemini 结构的正文转成 Markdown，并提取去重的文档链接', async () => {
  const html = await readFile(new URL('./fixtures/sample-response.html', import.meta.url), 'utf8');
  const { markdown, doc_links } = toMarkdown(html);
  const expected = [
    '## 北京天气', '**今日**', '-   气温\n    -   以观测为准', '2.  查询预报',
    '| 时段 | 天气 |', '| --- | --- |', '| 白天 | **晴** \\| 多云 |',
    '[查询链接](https://example.com/weather?q=beijing&unit=c)',
    '[相关对话](https://gemini.google.com/app/related)',
    '[调研文档](https://docs.google.com/document/d/demo/edit)',
    ['```js', 'const temperature = 2;', 'console.log(temperature);', '```'].join('\n'),
  ];
  for (const text of expected)
    assert.ok(markdown.includes(text), `Markdown 缺少 ${text}\n${markdown}`);
  assert.ok(!markdown.includes('复制'));
  assert.deepEqual(doc_links, ['https://docs.google.com/document/d/demo/edit']);
});

test('保留长回复正文', () => {
  const text = '正文'.repeat(40_000);
  assert.equal(toMarkdown(`<div data-model-response-turn-id="r_1"><p>${text}</p></div>`).markdown, text);
});

test('清除推荐追问、来源徽章和列表装饰序号等 data-hide-from-message-actions 节点', () => {
  const html = `<div data-model-response-turn-id="r_1">
    <div><p>7</p></div>
    <ol start="1"><li><div data-hide-from-message-actions=""><span>1.</span></div><p>第一条<span data-hide-from-message-actions=""><button type="button">来源</button></span></p></li></ol>
    <div data-hide-from-message-actions=""><div data-testid="elicitation"><h3>If you want to explore the number 7:</h3><button type="button">Explore more</button></div></div>
  </div>`;
  const { markdown } = toMarkdown(html);
  assert.equal(markdown, '7\n\n1.  第一条');
});
