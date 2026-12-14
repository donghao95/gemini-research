import type { Locator, Page } from 'playwright-core';
import type { Asked } from './actions.ts';
import { checkPage } from './connect.ts';
import { errorMessage } from './config.ts';

// 2026-12-01 真机核对过的标为“实测”，其余是候选，页面改版后先跑 probe 再改这里。
export const dom = {
  // 实测：输入框（页面里有两个，一个藏在屏幕外）。
  editor: 'rich-textarea [contenteditable="true"]',
  // 实测：新对话页才有的“对话/任务”切换栏，用来判断页面跳回了新对话页。
  modeSwitch: 'gem-segmented-button-row',
  // 实测：用户消息、模型回复、回复正文。
  userTurn: 'user-query',
  response: 'model-response',
  body: 'message-content',
  // 实测：任务和思考的步骤栏。标题带 done 类表示这一轮做完；步骤文字是进度；子智能体一行一个标签。
  stepsHeader: '.thinking-header',
  stepText: '.step-text',
  subagent: '.subagent-tag',
  // 2026-12-07 实测：一轮真正做完时，步骤列表最后一行是带对勾的“已完成”；派发回执的最后一行是子智能体行。
  // 回复底部“所有子智能体均已完成”那一栏重新打开页面后就没了，不能用来判断。
  stepsFinished: '.steps-list > .step-row:last-child > .step-marker gem-icon[fonticonname="check_circle"]',
  // 实测：任务要用户批准时的确认卡（如“要允许 Gemini 使用浏览器来处理任务吗？”）。
  confirmation: 'chat-window remy-confirmation-card-v2',
  chat: 'chat-window',
  // 实测：侧栏最近对话。
  recent: 'conversations-list',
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
  modelPicker: /(?:打开模式选择器|Open mode picker)/,
  hydrogen: /Hydrogen/,
  neon: /Neon/,
  carbon: /Carbon/,
  thinkingMenu: /^(?:思考等级|Thinking level)$/,
  low: /^(?:(?:已选中|Selected)\s*)?(?:低(?=\s|$)|Low\b)/i,
  medium: /^(?:(?:已选中|Selected)\s*)?(?:中(?=\s|$)|Medium\b)/i,
  high: /^(?:(?:已选中|Selected)\s*)?(?:高(?=\s|$)|High\b)/i,
  send: /^(?:发送|Send message)$/,
  copy: /^(?:复制|Copy)$/,
  // 2026-12-14 中英文实测：登录入口、对话操作菜单和删除确认。
  signIn: /^(?:Sign in|登录)$/,
  conversationActions: /^(?:打开对话操作菜单。?|Open menu for conversation actions\.?)$/,
  deleteMenuItem: /^(?:删除|Delete)$/,
  confirmDelete: /^(?:删除|Delete)$/,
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
  return new RegExp(`当前模式为“${model}${zh}”|currently\\s+${model}${en}$`);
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
    conversationActions: page.getByRole('button', { name: labels.conversationActions }),
    deleteMenuItem: page.getByRole('menuitem', { name: labels.deleteMenuItem }),
    dialog,
    confirmDelete: dialog.getByRole('button', { name: labels.confirmDelete }),
    modeSwitch,
    editor: page.locator(dom.editor),
    taskMode: modeSwitch.getByRole('button', { name: labels.taskMode }),
    chatMode: modeSwitch.getByRole('button', { name: labels.chatMode }),
    modelPicker: page.getByRole('button', { name: labels.modelPicker }),
    hydrogen: page.getByRole('menuitemradio', { name: labels.hydrogen }),
    neon: page.getByRole('menuitemradio', { name: labels.neon }),
    carbon: page.getByRole('menuitemradio', { name: labels.carbon }),
    thinkingMenu: page.getByRole('menuitem', { name: labels.thinkingMenu }),
    low: page.getByRole('menuitemradio', { name: labels.low }),
    medium: page.getByRole('menuitemradio', { name: labels.medium }),
    high: page.getByRole('menuitemradio', { name: labels.high }),
    send: page.getByRole('button', { name: labels.send }),
    // 候选：重新加载的页面上没见过停止按钮。
    stop: page.getByRole('button', { name: /^(?:停止(?:回答|回复|生成|响应|任务)?|Stop(?: response| generating)?)$/i }),
    userTurn: page.locator(dom.userTurn),
    response,
    body: response.locator(dom.body),
    // 实测：回复底部的“复制”按钮，回复完整写完才出现。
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
