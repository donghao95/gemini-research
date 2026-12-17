import type { Locator, Page } from 'playwright-core';
import type { Asked } from './actions.ts';
import { checkPage } from './connect.ts';
import { errorMessage } from './config.ts';

// 2026-12-01 真机核对过的标为“实测”，其余是候选，页面改版后先跑 probe 再改这里。
export const dom = {
  // 2026-12-16 实测：输入框只有一个，提示文字随模式变（对话“问问 Gemini”、任务“描述任务”），只认 data-test-id。
  editor: '[data-test-id="prompt-input"][contenteditable="true"]',
  // 2026-12-16 实测：新页面用 role=tab 的“对话/任务”切换栏。
  modeSwitch: 'div[role="tablist"]',
  // 2026-12-16 实测：用户消息和模型回复使用 data-test-id，旧自定义元素已消失。
  userTurn: '[data-test-id="user-query"]',
  response: 'section[data-test-id="model-response"]',
  // 2026-12-16 实测：外层回复容器带 data-model-response-turn-id，每轮恰好一个（内层另有嵌套的 data-inline-copy-host）。
  body: '[data-model-response-turn-id]',
  // 2026-12-16 实测：运行中为 div，完成或收起后为 button。
  stepsHeader: '[data-testid="spark-thinking-steps-header"]',
  // 2026-12-16 实测：步骤行带 data-step-type。
  stepText: '[data-testid="spark-thinking-step"]',
  // 2026-12-16 实测：子智能体标签使用 spark-subagent-tag。
  subagent: '[data-testid="spark-subagent-tag"]',
  // 2026-12-16 实测：最终总结最后一步为 COMPLETE，派发回执没有 COMPLETE。
  stepsFinished: '[data-testid="spark-thinking-step"][data-step-type="COMPLETE"]',
  // 候选：确认卡在新版页面尚未复核，暂留旧选择器待实测。
  confirmation: 'chat-window remy-confirmation-card-v2',
  chat: '[data-test-id="chat-app"]',
  // 2026-12-16 实测：侧栏容器是 data-test-id=side-nav，行内链接仍为 /app/。
  recent: '[data-test-id="side-nav"]',
  recentLink: 'a[href*="/app/"]',
  // 2026-12-14 中英文实测：只检查账号链接是否存在，不读取账号名称。
  accountLink: 'a[href*="accounts.google.com/SignOutOptions"]',
  signIn: 'a[href*="accounts.google.com/ServiceLogin"]',
  // 候选：报错容器，没见过真实报错。
  alert: '[role="alert"], [aria-live="assertive"]',
};

export const failureText = /出了点问题|发生错误|出错了|生成失败|无法生成|something went wrong|an error occurred|failed to generate/i;

// 中文等级后面一般是空格，不能用依赖单词字符的 \b。
export const labels = {
  taskMode: /^(?:任务|Task)$/,
  chatMode: /^(?:对话|Chat)$/,
  // 2026-12-16 中文界面改成“已选模型：Neon 高”，低等级不带后缀。
  // 英文 Open mode picker 为候选。
  modelPicker: /(?:已选模型：|Open mode picker)/,
  hydrogen: /Hydrogen/,
  neon: /Neon/,
  carbon: /Carbon/,
  // 2026-12-16 实测：菜单项无障碍名称含当前等级和 keyboard_arrow_right 图标文字。
  thinkingMenu: /^(?:思考等级|Thinking level)/,
  low: /^(?:(?:已选中|Selected)\s*)?(?:低(?=\s|$)|Low\b)/i,
  medium: /^(?:(?:已选中|Selected)\s*)?(?:中(?=\s|$)|Medium\b)/i,
  high: /^(?:(?:已选中|Selected)\s*)?(?:高(?=\s|$)|High\b)/i,
  // 2026-12-16 实测：新版发送和复制按钮分别是“发送消息”和“复制回答”。
  send: /^(?:发送消息|Send message)$/,
  copy: /^(?:复制回答|Copy)$/,
  // 2026-12-14 中英文实测：登录入口。
  signIn: /^(?:Sign in|登录)$/,
};

// 只校验模型时允许已选等级。低等级和任务模式都只显示模型名。
const suffixes = {
  any: ['(?:\\s+[低中高])?', '(?:\\s+(?:Low|Medium|High))?'],
  low: ['', ''],
  medium: ['\\s+中', '\\s+Medium'],
  high: ['\\s+高', '\\s+High'],
} as const;

export function pickerSelection(model: Asked['model'], thinking?: NonNullable<Asked['thinking']>) {
  const [zh, en] = suffixes[thinking ?? 'any'];
  return new RegExp(`^已选模型：${model}${zh}$|currently\\s+${model}${en}$`);
}

export function selectedModel(page: Page, model: Asked['model'], thinking?: NonNullable<Asked['thinking']>) {
  return locators(page).modelPicker.and(page.getByRole('button', { name: pickerSelection(model, thinking) }));
}

export function locators(page: Page) {
  const response = page.locator(dom.response);
  const modeSwitch = page.locator(dom.modeSwitch);
  const dialog = page.getByRole('dialog');
  return {
    accountLink: page.locator(dom.accountLink),
    signIn: page.locator(dom.signIn).or(page.getByRole('link', { name: labels.signIn }))
      .or(page.getByRole('button', { name: labels.signIn })),
    // 2026-12-16 实测：当前对话操作按钮使用 data-test-id。
    conversationActions: page.locator('[data-test-id="conversation-actions-menu-icon-button"]'),
    // 2026-12-16 实测：对话操作菜单的删除项是 data-test-id=delete-button。
    deleteMenuItem: page.locator('[data-test-id="delete-button"]'),
    dialog,
    // 2026-12-16 实测：删除确认按钮是 data-test-id=confirm-button。
    confirmDelete: dialog.locator('[data-test-id="confirm-button"]'),
    modeSwitch,
    editor: page.locator(dom.editor),
    taskMode: modeSwitch.getByRole('tab', { name: labels.taskMode }),
    chatMode: modeSwitch.getByRole('tab', { name: labels.chatMode }),
    // 2026-12-16 实测：按钮有稳定的 data-test-id，aria-label 是“已选模型：模型 [等级]”。
    modelPicker: page.locator('[data-test-id="bard-mode-menu-button"]'),
    hydrogen: page.getByRole('menuitemradio', { name: labels.hydrogen }),
    neon: page.getByRole('menuitemradio', { name: labels.neon }),
    carbon: page.getByRole('menuitemradio', { name: labels.carbon }),
    thinkingMenu: page.getByRole('menuitem', { name: labels.thinkingMenu }),
    low: page.getByRole('menuitemradio', { name: labels.low }),
    medium: page.getByRole('menuitemradio', { name: labels.medium }),
    high: page.getByRole('menuitemradio', { name: labels.high }),
    send: page.getByRole('button', { name: labels.send }),
    // 候选：重新加载的页面上没见过停止按钮。
    // 2026-12-16 实测：生成中按钮为“停止回答”。
    stop: page.getByRole('button', { name: /^(?:停止回答|Stop(?: response| generating)?)$/i }),
    userTurn: page.locator(dom.userTurn),
    response,
    body: response.locator(dom.body),
    // 2026-12-16 实测：回复底部的“复制回答”按钮，回复完整写完才出现。
    copy: response.getByRole('button', { name: labels.copy }),
    stepsHeader: response.locator(dom.stepsHeader),
    stepText: response.locator(dom.stepText),
    subagent: response.locator(dom.subagent),
    stepsFinished: response.locator(dom.stepsFinished),
    confirmation: page.locator(dom.confirmation),
    recent: page.locator(dom.recent),
    recentLink: page.locator(dom.recent).locator(dom.recentLink),
    alert: page.locator(dom.alert).filter({ hasText: failureText }),
  };
}

export type SelectorName = keyof ReturnType<typeof locators>;

export async function withElement<T>(page: Page, name: SelectorName, action: (element: Locator) => Promise<T>) {
  checkPage(page);
  const element = locators(page)[name].filter({ visible: true });
  try {
    return await action(element);
  } catch (error) {
    throw new Error(`Selector ${name} failed at ${page.url()}: ${errorMessage(error)}`);
  }
}
