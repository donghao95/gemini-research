import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Page } from 'playwright-core';
import { errorMessage, runtimeDir } from './config.ts';
import type { Tabs } from './connect.ts';
import { labels, locators } from './selectors.ts';

export class AskSelectionError extends Error {
  readonly kind: 'model' | 'thinking level';
  readonly expected: string;

  constructor(kind: AskSelectionError['kind'], expected: string, cause: unknown) {
    super(`modelPicker did not show ${kind} ${expected}: ${errorMessage(cause)}`, { cause });
    this.kind = kind;
    this.expected = expected;
  }
}

export class AskConversationTimeout extends Error {}

async function readPage(page: Page) {
  const loc = locators(page);
  const picker = loc.modelPicker.first();
  const send = page.getByRole('button', { name: labels.send, includeHidden: true });
  const visibleSend = loc.send.filter({ visible: true });
  const [state, pickerSnapshot, sendState, editorCounts] = await Promise.all([
    page.evaluate(() => ({
      visibilityState: document.visibilityState,
      hasFocus: document.hasFocus(),
      wasDiscarded: (document as Document & { wasDiscarded?: boolean }).wasDiscarded ?? null,
      performance_now_ms: performance.now(),
    })),
    picker.count().then(count => count ? picker.ariaSnapshotJSON({ depth: 1 }) : []),
    visibleSend.count().then(async count => {
      const button = count ? visibleSend.first() : send.first();
      return { visible: count > 0, disabled: await button.count() ? await button.isDisabled() : null };
    }),
    loc.editor.filter({ visible: true }).first().evaluateAll(editors =>
      editors.map(editor => [...(editor as HTMLElement).innerText.trim()].length)),
  ]);
  return {
    ...state,
    model_picker_name: (pickerSnapshot as { name?: string }[])[0]?.name ?? null,
    send_visible: sendState.visible,
    send_disabled: sendState.disabled,
    editor_characters: editorCounts[0] ?? null,
  };
}

type PageState = Awaited<ReturnType<typeof readPage>>;
type TabState = Omit<NonNullable<ReturnType<Tabs['workTabState']>>, 'page'>;

export type AskDiagnostics = {
  time: string;
  url: string | null;
  page: PageState | null;
  page_error: string | null;
  tab: TabState | null;
  screenshot_path: string | null;
  screenshot_error: string | null;
};

export function formatAskFailure(error: unknown, { url, page }: AskDiagnostics) {
  if (error instanceof AskSelectionError) {
    const name = page?.model_picker_name;
    const actual = name?.match(/当前模式为“([^”]+)”/)?.[1] ?? name?.match(/currently\s+(.+)$/)?.[1];
    return `modelPicker at ${url}: expected ${error.kind} ${error.expected}, found ${actual ?? 'unknown'}.`;
  }
  if (error instanceof AskConversationTimeout)
    return `The prompt may have been sent without a conversation ID. Check gemini-research list before resending. URL: ${url}`;
  return errorMessage(error);
}

export function formatAskDiagnostics(diagnostics: AskDiagnostics) {
  const { url, page, tab, screenshot_path, screenshot_error, page_error } = diagnostics;
  const seconds = (value: number | null | undefined) => value == null ? 'unknown' : `${value.toFixed(1)}s`;
  const pageLine = page
    ? `Page visibility=${page.visibilityState}, focus=${page.hasFocus}, discarded=${page.wasDiscarded}, age=${page.performance_now_ms.toFixed(1)}ms`
    : `Page read failed: ${page_error}`;
  const controls = page
    ? `modelPicker=${page.model_picker_name ?? 'missing'}, send visible=${page.send_visible}, disabled=${page.send_disabled}, editor characters=${page.editor_characters ?? 'unknown'}`
    : null;
  return [
    `URL: ${url ?? 'unknown'}`,
    pageLine,
    `Work tab age=${seconds(tab?.age_seconds)}, since previous use=${seconds(tab?.since_previous_use_seconds)}`,
    controls,
    screenshot_error === null ? `Screenshot: ${screenshot_path}` : `Screenshot failed: ${screenshot_error}`,
  ].filter(Boolean).join('\n');
}

async function readPageWithTimeout(page: Page, timeout: number) {
  // 页面冻结时，直接执行页面脚本可能一直没有响应，由 Node 定时结束读取。
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Page read timed out after ${timeout / 1000}s`)), timeout);
  });
  try {
    return await Promise.race([readPage(page), deadline]);
  } finally {
    clearTimeout(timer);
  }
}

export async function reportAskFailure(tabs: Tabs, error: unknown) {
  const time = new Date().toISOString();
  const directory = join(runtimeDir, 'diagnostics');
  const base = join(directory, `${time.replaceAll(':', '-')}-ask`);
  const workTab = tabs.workTabState();
  const page = workTab?.page;
  const diagnostics: AskDiagnostics = {
    time,
    url: page?.url() ?? null,
    page: null,
    page_error: 'No work tab',
    tab: workTab && {
      age_seconds: workTab.age_seconds,
      since_previous_use_seconds: workTab.since_previous_use_seconds,
    },
    screenshot_path: null,
    screenshot_error: 'No work tab',
  };
  if (page) {
    try {
      diagnostics.page = await readPageWithTimeout(page, tabs.pageTimeoutMs);
      diagnostics.page_error = null;
    } catch (failure) {
      diagnostics.page_error = errorMessage(failure);
    }
  }
  const directoryReady = mkdir(directory, { mode: 0o700, recursive: true });
  if (page) {
    try {
      await directoryReady;
      const screenshot = await page.screenshot({ timeout: tabs.pageTimeoutMs, caret: 'initial' });
      await writeFile(base + '.png', screenshot, { mode: 0o600, flag: 'wx' });
      diagnostics.screenshot_path = base + '.png';
      diagnostics.screenshot_error = null;
    } catch (failure) {
      diagnostics.screenshot_error = errorMessage(failure);
    }
  }
  const message = formatAskFailure(error, diagnostics);
  const details = formatAskDiagnostics(diagnostics);
  const path = base + '.json';
  try {
    await directoryReady;
    await writeFile(path, JSON.stringify({
      ...diagnostics, error: message, original_error: errorMessage(error), details,
    }, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
    return new Error(`${message}\n${details}\nDiagnostics: ${path}`, { cause: error });
  } catch (failure) {
    return new Error(`${message}\n${details}\nFailed to write diagnostics: ${errorMessage(failure)}`, { cause: error });
  }
}
