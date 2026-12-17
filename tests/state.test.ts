import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseHTML } from 'linkedom';
import { dom, labels } from '../src/selectors.ts';
import { readResponseContent } from '../src/snapshot.ts';
import { classify, decideWait, decideWaitPollError, type LastResponse, type StateSnapshot } from '../src/state.ts';

const finished: LastResponse = { stepsDone: true, awaitingSubagents: false, bodyLength: 120, hasActions: true };
const snapshot: StateSnapshot = {
  url: 'https://gemini.google.com/app/123',
  sinceSent: 30,
  confirmation: false,
  pageError: false,
  stopVisible: false,
  last: finished,
};
const stallSeconds = 120;
const state = (patch: Partial<StateSnapshot>) => classify({ ...snapshot, ...patch }, stallSeconds);
const withLast = (patch: Partial<LastResponse>) => state({ last: { ...finished, ...patch } });

test('最后一条回复写完、有正文和复制按钮时完成，普通对话没有步骤栏也一样', () => {
  assert.equal(state({}), 'done');
  assert.equal(withLast({ stepsDone: null }), 'done');
});

test('还没有回复、步骤栏没走完、正文或复制按钮还没出来时在运行', () => {
  assert.equal(state({ last: null }), 'running');
  assert.equal(withLast({ stepsDone: false }), 'running');
  assert.equal(withLast({ bodyLength: 0 }), 'running');
  assert.equal(withLast({ hasActions: false }), 'running');
  assert.equal(state({ stopVisible: true }), 'running');
});

test('这一轮派出了子智能体，等它们交回再写最终回复，期间算运行', () => {
  // 派发回复也有正文和复制按钮，步骤栏会标完成。
  assert.equal(withLast({ awaitingSubagents: true }), 'running');
});

// 只保留状态判定涉及的结构，不依赖本地 probe 生成的私人对话。
function subagentResponse(lastStep: string, copy: string) {
  const { document } = parseHTML(`<section data-test-id="model-response">
    <div data-testid="spark-thinking-steps">
      <button data-testid="spark-thinking-steps-header" type="button">
        <span>调研进展</span>
        <span aria-hidden="true">keyboard_arrow_down</span>
      </button>
      <div data-testid="spark-thinking-steps-window">
        <div data-step-type="SUBAGENT_ROW" data-testid="spark-thinking-step">${'<span data-testid="spark-subagent-tag">智能体</span>'.repeat(4)}</div>
        ${lastStep}
      </div>
    </div>
    <div data-model-response-turn-id="r_1">结果</div>
    <button aria-label="${copy}"></button>
  </section>`);
  const { last, progress } = readResponseContent(dom, document);
  assert.ok(last);
  assert.equal(document.querySelectorAll(dom.subagent).length, 4);
  const hasActions = labels.copy.test(document.querySelector('button[aria-label]')!.getAttribute('aria-label')!);
  return { last: { ...last, hasActions }, progress };
}

test('最终回复带已交回的子智能体标签时判定完成', () => {
  const { last, progress } = subagentResponse(`<div data-step-type="COMPLETE" data-testid="spark-thinking-step">
    <span aria-hidden="true">check_circle</span><span>完成</span></div>`, 'Copy');
  assert.equal(last.stepsDone, true);
  assert.equal(last.awaitingSubagents, false);
  assert.equal(progress, '调研进展｜完成');
  assert.equal(state({ last }), 'done');
});

test('派发回执的步骤列表停在子智能体行，判定运行', () => {
  const { last } = subagentResponse('', '复制回答');
  assert.equal(last.stepsDone, true);
  assert.equal(last.awaitingSubagents, true);
  assert.equal(state({ last }), 'running');
});

test('思考中的步骤标题为 div 且排除隐藏图标文字', () => {
  const { document } = parseHTML(`<section data-test-id="model-response">
    <div data-testid="spark-thinking-steps">
      <div data-testid="chat-turn-thinking" role="status">
        <div data-testid="spark-thinking-steps-header">
          <span aria-hidden="true" data-testid="thinking-dots-animation"><svg></svg></span>
          <span>正在深入思考…</span>
        </div>
      </div>
    </div>
  </section>`);
  const { last, progress } = readResponseContent(dom, document);
  assert.ok(last);
  assert.equal(last.stepsDone, false);
  assert.equal(last.awaitingSubagents, false);
  assert.equal(progress, '正在深入思考…');
  assert.equal(state({ last: { ...last, hasActions: false } }), 'running');
});

test('有确认卡时等用户选', () => {
  assert.equal(state({ confirmation: true, last: { ...finished, awaitingSubagents: true } }), 'needs_input');
});

test('刚发出的对话还没存好会跳回新对话页，超过时限才算失败', () => {
  const app = 'https://gemini.google.com/app?hl=zh';
  assert.equal(state({ url: app, sinceSent: 6 }), 'running');
  assert.equal(state({ url: app, sinceSent: 120 }), 'failed');
  assert.equal(state({ url: app, sinceSent: null }), 'failed');
});

test('页面明确报错时失败', () => {
  assert.equal(state({ pageError: true }), 'failed');
});

const confirmMs = 90_000;
const deadline = 180_000;

test('首次 done 只记时间，连续 done 满确认间隔才成功退出', () => {
  const first = decideWait('done', null, 0, confirmMs, deadline);
  assert.deepEqual(first, { doneSince: 0, exitCode: null });
  const early = decideWait('done', first.doneSince, 15_000, confirmMs, deadline);
  assert.deepEqual(early, { doneSince: 0, exitCode: null });
  assert.deepEqual(decideWait('done', early.doneSince, 90_000, confirmMs, deadline),
    { doneSince: 0, exitCode: 0 });
});

test('复核时变回 running，丢弃上一次 done 的计时', () => {
  const first = decideWait('done', null, 0, confirmMs, deadline);
  const running = decideWait('running', first.doneSince, 15_000, confirmMs, deadline);
  assert.deepEqual(running, { doneSince: null, exitCode: null });
  assert.deepEqual(decideWait('done', running.doneSince, 90_000, confirmMs, deadline),
    { doneSince: 90_000, exitCode: null });
});

test('needs_input 和 failed 在确认期间也立即退出', () => {
  assert.deepEqual(decideWait('needs_input', 0, 15_000, confirmMs, deadline),
    { doneSince: null, exitCode: 2 });
  assert.deepEqual(decideWait('failed', 0, 15_000, confirmMs, deadline),
    { doneSince: null, exitCode: 1 });
});

test('确认时间计入超时，晚到的 done 不能确认成功', () => {
  assert.deepEqual(decideWait('done', null, deadline, confirmMs, deadline),
    { doneSince: null, exitCode: 1 });
  assert.deepEqual(decideWait('done', 0, deadline, confirmMs, deadline),
    { doneSince: null, exitCode: 1 });
});

const toleranceMs = 30_000;

test('首次轮询失败从零秒开始，继续查询', () => {
  assert.deepEqual(decideWaitPollError(true, null, 1000, toleranceMs),
    { failingSince: 1000, failingForSeconds: 0, giveUp: false });
});

test('连续失败未超过容忍窗口时继续查询，持续秒数向下取整', () => {
  assert.deepEqual(decideWaitPollError(true, 0, 15_999, toleranceMs),
    { failingSince: 0, failingForSeconds: 15, giveUp: false });
  assert.equal(decideWaitPollError(true, 0, toleranceMs, toleranceMs).giveUp, false);
});

test('连续失败超过容忍窗口时放弃', () => {
  assert.deepEqual(decideWaitPollError(true, 0, toleranceMs + 1, toleranceMs),
    { failingSince: 0, failingForSeconds: 30, giveUp: true });
});

test('查询成功清零，下次失败重新计时', () => {
  const first = decideWaitPollError(true, null, 0, toleranceMs);
  const success = decideWaitPollError(false, first.failingSince, 20_000, toleranceMs);
  assert.equal(success.failingSince, null);
  assert.deepEqual(decideWaitPollError(true, success.failingSince, 35_000, toleranceMs),
    { failingSince: 35_000, failingForSeconds: 0, giveUp: false });
});
