import type { Page } from 'playwright-core';
import { checkPage } from './connect.ts';
import { dom, labels, locators } from './selectors.ts';
import type { StateSnapshot } from './state.ts';

export type Observation = Omit<StateSnapshot, 'sinceSent'> & { progress: string | null };

export function readResponseContent(selectors: typeof dom, root: Document = document) {
  const text = (element: Element | null | undefined) => {
    if (!element)
      return '';
    const clone = element.cloneNode(true) as Element;
    clone.querySelectorAll('[aria-hidden="true"]').forEach(node => node.remove());
    return (clone.textContent ?? '').trim().replace(/\s+/g, ' ');
  };
  const turns = root.querySelectorAll(selectors.userTurn);
  const lastUser = turns[turns.length - 1];
  const responses = root.querySelectorAll(selectors.response);
  const last = responses[responses.length - 1];
  if (!last || (lastUser && !(lastUser.compareDocumentPosition(last) & Node.DOCUMENT_POSITION_FOLLOWING)))
    return { last: null, progress: null };
  const header = last.querySelector(selectors.stepsHeader);
  const steps = last.querySelectorAll(selectors.stepText);
  const progress = [text(header), text(steps[steps.length - 1])].filter(Boolean).join('｜');
  return {
    last: {
      stepsDone: header ? header.localName === 'button' : null,
      awaitingSubagents: last.querySelector(selectors.subagent) !== null &&
        last.querySelector(selectors.stepsFinished) === null,
      bodyLength: last.querySelector<HTMLElement>(selectors.body)?.innerText.trim().length ?? 0,
    },
    progress: progress || null,
  };
}

export async function observe(page: Page): Promise<Observation> {
  checkPage(page);
  const loc = locators(page);
  const [content, stopVisible, pageError, confirmation] = await Promise.all([
    page.evaluate(readResponseContent, dom),
    loc.stop.filter({ visible: true }).count(),
    loc.alert.filter({ visible: true }).count(),
    // 同一张确认卡会在页面里渲染几份，取第一份可见的。
    loc.confirmation.filter({ visible: true }).first().evaluateAll(cards => cards.map(card => {
      const question = card.querySelector('p')?.textContent?.trim();
      const options = [...card.querySelectorAll('button')].map(button => button.textContent?.trim()).filter(Boolean);
      return `${question}（${options.join(' / ')}）`;
    })),
  ]);
  const last = content.last && {
    ...content.last,
    hasActions: await loc.response.last().getByRole('button', { name: labels.copy })
      .filter({ visible: true }).count() > 0,
  };
  return {
    url: page.url(),
    stopVisible: stopVisible > 0,
    pageError: pageError > 0,
    confirmation: confirmation.length > 0,
    last,
    progress: confirmation[0] ?? content.progress,
  };
}
