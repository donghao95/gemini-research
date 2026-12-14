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
  assert.equal(toMarkdown(`<message-content><p>${text}</p></message-content>`).markdown, text);
});
