import { errors, type Locator, type Page } from 'playwright-core';
import { AskConversationTimeout, AskSelectionError, reportAskFailure } from './ask-diagnostics.ts';
import { conversationId, type Tabs, waitForElementOrURL } from './connect.ts';
import type { AskInput, SendInput } from './contracts.ts';
import { errorMessage, SetupError } from './config.ts';
import { recordAsk } from './history.ts';
import { dom, locators, selectedModel, withElement } from './selectors.ts';

const modelSelector = { Neon: 'neon', Hydrogen: 'hydrogen', Carbon: 'carbon' } as const;
const modes = { task: 'task', research: 'task', 任务: 'task', chat: 'chat', 对话: 'chat' } as const;
const levels = { low: 'low', 低: 'low', medium: 'medium', 中: 'medium', high: 'high', 高: 'high' } as const;

export function normalizeAsk({ mode, thinking, model }: AskInput) {
  const selected = modes[mode];
  return { mode: selected, model, thinking: selected === 'chat' ? levels[thinking] : null };
}

export type Asked = ReturnType<typeof normalizeAsk> & {
  conversation_id: string;
  url: string;
  sent_at: string;
};

async function pasteAndSend(page: Page, prompt: string) {
  await withElement(page, 'editor', editor => editor.evaluate((element, text) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', text);
    (element as HTMLElement).focus();
    // Gemini 会把没发出的草稿带到新标签，先清空输入框。
    getSelection()!.selectAllChildren(element);
    document.execCommand('delete');
    element.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
  }, prompt));
  const filledEditor = locators(page).editor.filter({ visible: true, hasText: /\S/ });
  const enabled = page.locator(':not(:disabled):not([disabled]):not([aria-disabled="true"])');
  // 派发事件前，定位器会在 Playwright 侧按定时器等到所有条件同时满足，上限是标签的 page_timeout。
  await withElement(page, 'send', button => page.locator('body').filter({ has: filledEditor })
    .locator(button.and(enabled)).dispatchEvent('click'));
  return new Date().toISOString();
}

export async function ask(tabs: Tabs, input: AskInput): Promise<Asked> {
  try {
    return await tabs.use(undefined, page => askIn(page, input));
  } catch (error) {
    if (error instanceof SetupError)
      throw error;
    throw await reportAskFailure(tabs, error);
  }
}

export async function deleteConversation(page: Page, conversation_id: string) {
  const loc = locators(page);
  for (const name of ['conversationActions', 'deleteMenuItem', 'confirmDelete'] as const)
    await withElement(page, name, button => button.dispatchEvent('click'));
  await loc.dialog.waitFor({ state: 'detached' });
  await loc.recent.locator(`a[href*="/app/${conversation_id}"]`).first().waitFor({ state: 'detached' });
  await waitForElementOrURL(page, loc.modeSwitch, url => conversationId(url.href) !== conversation_id);
  return { conversation_id, deleted: true };
}

async function waitForSelection(selection: Locator, kind: AskSelectionError['kind'], expected: string) {
  try {
    // 工作标签的默认等待上限由 page_timeout 设置。
    await selection.first().waitFor({ state: 'attached' });
  } catch (error) {
    throw new AskSelectionError(kind, expected, error);
  }
}

async function askIn(page: Page, input: AskInput): Promise<Asked> {
  const { prompt } = input;
  const { mode, model, thinking } = normalizeAsk(input);
  // 程序的标签在后台，Chrome 不处理 CDP 鼠标输入，也不跑动画帧，Playwright 的 click 会卡在“稳定”检查。
  // 所以一律在页面里派发 click 事件。
  await withElement(page, mode === 'task' ? 'taskMode' : 'chatMode', button => button.dispatchEvent('click'));
  await withElement(page, 'modelPicker', button => button.dispatchEvent('click'));
  await withElement(page, modelSelector[model], option => option.dispatchEvent('click'));
  await waitForSelection(selectedModel(page, model), 'model', model);
  if (thinking !== null) {
    await withElement(page, 'modelPicker', button => button.dispatchEvent('click'));
    await withElement(page, 'thinkingMenu', item => item.dispatchEvent('click'));
    await withElement(page, thinking, option => option.dispatchEvent('click'));
    await waitForSelection(selectedModel(page, model, thinking), 'thinking level', thinking);
  }
  const sentAt = await pasteAndSend(page, prompt);
  let id: string;
  try {
    await page.waitForURL(url => conversationId(url.href) !== null, { waitUntil: 'commit' });
    id = conversationId(page.url())!;
  } catch (error) {
    const message = `Failed to get the conversation ID at ${page.url()}: ${errorMessage(error)}`;
    if (error instanceof errors.TimeoutError)
      throw new AskConversationTimeout(message, { cause: error });
    throw new Error(message, { cause: error });
  }
  const asked: Asked = {
    conversation_id: id, url: page.url(), mode, model,
    thinking, sent_at: sentAt,
  };
  await recordAsk(asked, prompt);
  return asked;
}

export async function send(page: Page, { conversation_id, prompt }: SendInput) {
  const turns = await page.locator(dom.userTurn).count();
  const sentAt = await pasteAndSend(page, prompt);
  try {
    await page.waitForFunction(
      ({ selector, before }) => document.querySelectorAll(selector).length > before,
      { selector: dom.userTurn, before: turns },
    );
  } catch (error) {
    throw new Error(`No new userTurn at ${page.url()}: ${errorMessage(error)}`);
  }
  return { conversation_id, sent_at: sentAt };
}
