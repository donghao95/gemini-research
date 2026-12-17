import { chromium, type Browser, type Locator, type Page } from 'playwright-core';
import { type Config, errorMessage, runtimeDir, SetupError } from './config.ts';
import type { CheckStatus } from './doctor.ts';
import { openRelay } from './relay.ts';
import { locators } from './selectors.ts';

export const geminiOrigin = 'https://gemini.google.com';
export const appUrl = geminiOrigin + '/app';

export function conversationId(url: string): string | null {
  const parsed = new URL(url);
  return parsed.origin === geminiOrigin
    ? /^\/app\/([a-zA-Z0-9_-]+)\/?$/.exec(parsed.pathname)?.[1] ?? null
    : null;
}

export const signInAction = `Open ${appUrl} in Chrome and sign in with your Google account.`;

export function isGeminiPage(address: string) {
  const url = new URL(address);
  return url.origin === geminiOrigin && /^\/app(?:\/|$)/.test(url.pathname);
}

export function checkPage(page: Page) {
  if (!isGeminiPage(page.url()))
    throw new SetupError(`${signInAction} Run gemini-research doctor for guided setup.`);
}

type LoginSignals = { signIn: boolean; accountLink: boolean; modelPicker: boolean };

export function signedOut({ signIn, accountLink, modelPicker }: LoginSignals, requireAccount = false) {
  return signIn && !accountLink && (requireAccount || !modelPicker);
}

// 后台标签会被下一条命令复用，任一条件成立后取消另一项等待。
export async function waitForElementOrURL(page: Page, element: Locator, matches: (url: URL) => boolean) {
  const controller = new AbortController();
  const { signal } = controller;
  try {
    await Promise.race([
      element.waitFor({ state: 'attached', signal }),
      page.waitForURL(matches, { waitUntil: 'commit', signal }),
    ]);
  } finally {
    controller.abort();
  }
}

async function waitForGemini(page: Page, requireAccount = false) {
  checkPage(page);
  const loc = locators(page);
  const signIn = loc.signIn.filter({ visible: true });
  // 自检需要明确的账号标志，普通操作在模式选择器可用时即可继续。
  const ready = requireAccount ? loc.accountLink : loc.modelPicker.filter({ visible: true });
  await waitForElementOrURL(page, ready.or(signIn).first(), url => !isGeminiPage(url.href));
  checkPage(page);
  const [login, account, picker] = await Promise.all([signIn.count(), loc.accountLink.count(), loc.modelPicker.isVisible()]);
  if (signedOut({ signIn: login > 0, accountLink: account > 0, modelPicker: picker }, requireAccount))
    throw new SetupError(`${signInAction} Run gemini-research doctor for guided setup.`);
  await loc.modelPicker.waitFor();
  return loc;
}

export async function inspectSession(tabs: Tabs): Promise<CheckStatus> {
  let page: Page | undefined;
  try {
    page = await tabs.open();
    const loc = await waitForGemini(page, true);
    await loc.editor.filter({ visible: true }).first().waitFor();
    const label = await loc.modelPicker.getAttribute('aria-label');
    const language = label?.startsWith('已选模型：') ? 'zh' : label?.includes('Open mode picker') ? 'en' : 'unknown';
    return { ok: true, details: { signed_in: true, ui_language: language, active_mode_label: label } };
  } catch (error) {
    if (page && (error instanceof SetupError || !isGeminiPage(page.url()))) {
      // 登录跳转的查询参数可能含有账号信息。
      const url = new URL(page.url());
      return { ok: false, details: { signed_in: false, url: url.origin + url.pathname } };
    }
    return { ok: false, error: 'Could not load Gemini or verify the account, editor and mode picker.' };
  }
}

// 程序只用一个工作标签，放在扩展建的标签组里，所有操作排队轮流用它。
// 标签在后台，不实时渲染流式回复，所以每次操作都重新加载对应网址，读最新状态。
export class Tabs {
  private readonly browser: Browser;
  private readonly config: Config;
  private workTab?: {
    page: Page;
    createdAt: number;
    usedAt: number | null;
    previousUsedAt: number | null;
  };

  private constructor(browser: Browser, config: Config) {
    this.browser = browser;
    this.config = config;
  }

  static async connect(config: Config, token: string, disconnected: () => void) {
    const relay = await openRelay(config, token);
    try {
      const browser = await chromium.connectOverCDP(relay, {
        noDefaults: true,
        artifactsDir: runtimeDir,
        timeout: config.connect_timeout * 1000,
      });
      browser.once('disconnected', disconnected);
      return new Tabs(browser, config);
    } catch (error) {
      relay.close();
      throw error;
    }
  }

  async close() {
    await this.workTab?.page.close();
    await this.browser.close();
  }

  get pageTimeoutMs() {
    return this.config.page_timeout * 1000;
  }

  workTabState() {
    if (!this.workTab)
      return null;
    const { page, createdAt, previousUsedAt } = this.workTab;
    const now = performance.now();
    return {
      page,
      age_seconds: (now - createdAt) / 1000,
      since_previous_use_seconds: previousUsedAt === null ? null : (now - previousUsedAt) / 1000,
    };
  }

  async open(id?: string) {
    // 用户手动关掉工作标签时重开一个。
    if (!this.workTab || this.workTab.page.isClosed()) {
      this.workTab = undefined;
      const page = await this.browser.contexts()[0].newPage();
      this.workTab = { page, createdAt: performance.now(), usedAt: null, previousUsedAt: null };
      page.setDefaultTimeout(this.pageTimeoutMs);
      page.setDefaultNavigationTimeout(this.pageTimeoutMs);
    }
    const { page, usedAt } = this.workTab;
    this.workTab.previousUsedAt = usedAt;
    this.workTab.usedAt = performance.now();
    await page.goto(id ? `${appUrl}/${id}` : appUrl, { waitUntil: 'domcontentloaded' });
    return page;
  }

  async use<T>(id: string | undefined, action: (page: Page) => Promise<T>): Promise<T> {
    const page = await this.open(id);
    let name = 'modelPicker';
    try {
      const loc = await waitForGemini(page);
      // 还没存好的对话会跳回新对话页，那里有“对话/任务”切换栏。
      if (id) {
        name = 'userTurn or taskMode';
        await loc.userTurn.or(loc.taskMode).first().waitFor({ state: 'attached' });
      }
    } catch (error) {
      if (error instanceof SetupError)
        throw error;
      throw new Error(`Selector ${name} failed at ${page.url()}: ${errorMessage(error)}`);
    }
    return action(page);
  }
}

export function useConversation<T>(tabs: Tabs, id: string, action: (page: Page) => Promise<T>): Promise<T> {
  return tabs.use(id, page => {
    if (conversationId(page.url()) !== id)
      throw new Error(`Conversation ${id} not found at ${page.url()}`);
    return action(page);
  });
}
