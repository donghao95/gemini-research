export type State = 'running' | 'needs_input' | 'done' | 'failed';

type WaitDecision = { doneSince: number | null; exitCode: 0 | 1 | 2 | null };

export function decideWait(
  state: State, doneSince: number | null, now: number, confirmMs: number, deadline: number,
): WaitDecision {
  if (state === 'needs_input')
    return { doneSince: null, exitCode: 2 };
  if (state === 'failed' || now >= deadline)
    return { doneSince: null, exitCode: 1 };
  if (state === 'running')
    return { doneSince: null, exitCode: null };
  if (doneSince !== null && now - doneSince >= confirmMs)
    return { doneSince, exitCode: 0 };
  return { doneSince: doneSince ?? now, exitCode: null };
}

export function decideWaitPollError(
  failed: boolean, failingSince: number | null, now: number, toleranceMs: number,
) {
  if (!failed)
    return { failingSince: null, failingForSeconds: 0, giveUp: false };
  const start = failingSince ?? now;
  const elapsedMs = now - start;
  return { failingSince: start, failingForSeconds: Math.floor(elapsedMs / 1000), giveUp: elapsedMs > toleranceMs };
}

// 最后一个用户回合之后的那条回复。
export type LastResponse = {
  // 步骤栏标了完成为 true，还在走为 false，没有步骤栏（普通对话）为 null。
  stepsDone: boolean | null;
  // 这一轮有子智能体标签，且步骤列表还没走到最后那行带对勾的“已完成”（派发回执就是这样）。
  awaitingSubagents: boolean;
  bodyLength: number;
  // 回复底部的复制按钮，写完才出现。
  hasActions: boolean;
};

// 每次都重新加载页面再读。后台标签看不到流式输出，所以只看加载出来的结构。
export type StateSnapshot = {
  url: string;
  // 距本地记录的发送时间的秒数；不是本程序发的对话为 null。
  sinceSent: number | null;
  confirmation: boolean;
  pageError: boolean;
  stopVisible: boolean;
  last: LastResponse | null;
};

export function classify(snapshot: StateSnapshot, stallSeconds: number): State {
  const path = new URL(snapshot.url).pathname;
  // 刚发出的对话要几秒才存好，这期间打开会跳回新对话页；过了 stallSeconds 还这样就是对话没了。
  if (path === '/app' || path === '/app/')
    return snapshot.sinceSent !== null && snapshot.sinceSent < stallSeconds ? 'running' : 'failed';
  if (snapshot.pageError)
    return 'failed';
  if (snapshot.confirmation)
    return 'needs_input';
  const last = snapshot.last;
  if (snapshot.stopVisible || !last || last.stepsDone === false || last.awaitingSubagents)
    return 'running';
  return last.bodyLength > 0 && last.hasActions ? 'done' : 'running';
}
