import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Page } from 'playwright-core';
import { deleteConversation } from '../src/actions.ts';
import { appUrl, useConversation, type Tabs } from '../src/connect.ts';
import { dom } from '../src/selectors.ts';

test('对话跳回新对话页或进入其他对话时不执行删除', async () => {
  for (const url of [appUrl, appUrl + '/other']) {
    const tabs = {
      use: (id: string, action: (page: Page) => Promise<unknown>) => action({ url: () => url } as Page),
    } as unknown as Tabs;
    await assert.rejects(async () => useConversation(tabs, 'sample', async () => assert.fail('不应点击删除')),
      /Conversation sample not found/);
  }
});

test('删除依次派发三个点击并确认弹窗、侧栏和对话页状态', async () => {
  const events: string[] = [];
  function locator(path: string) {
    return {
      locator: (selector: string) => locator(path + '/' + selector),
      getByRole: (role: string, options?: { name: RegExp }) => locator(path + '/' + role + (options?.name ?? '')),
      filter() { return this; },
      first() { return this; },
      or() { return this; },
      async dispatchEvent(event: string) { events.push(event + ' ' + path); },
      async waitFor({ state }: { state: string }) { events.push(state + ' ' + path); },
    };
  }
  const page = {
    ...locator(''),
    url: () => appUrl + '/sample',
    async waitForURL(predicate: (url: URL) => boolean) {
      assert.equal(predicate(new URL(appUrl + '/sample')), false);
      assert.equal(predicate(new URL(appUrl)), true);
      events.push('url');
    },
  } as unknown as Page;
  assert.deepEqual(await deleteConversation(page, 'sample'), { conversation_id: 'sample', deleted: true });
  assert.deepEqual(events, [
    'click /[data-test-id="conversation-actions-menu-icon-button"]',
    'click /[data-test-id="delete-button"]',
    'click /dialog/[data-test-id="confirm-button"]',
    'detached /dialog',
    'detached /' + dom.recent + '/a[href*="/app/sample"]',
    'attached /' + dom.modeSwitch,
    'url',
  ]);
});
