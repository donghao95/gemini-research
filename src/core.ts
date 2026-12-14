import { mkdir, writeFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import type { Page } from 'playwright-core';
import { ask, deleteConversation, send } from './actions.ts';
import { type Config, errorMessage, runtimeDir } from './config.ts';
import { checkPage, conversationId, inspectSession, type Tabs, useConversation } from './connect.ts';
import { type Command, type Input } from './contracts.ts';
import { elapsedSeconds } from './history.ts';
import { toMarkdown } from './markdown.ts';
import { locators, withElement } from './selectors.ts';
import { observe } from './snapshot.ts';
import { classify, type State } from './state.ts';

export type Status = {
  conversation_id: string;
  state: State;
  progress: string | null;
  elapsed_s: number | null;
  has_reply: boolean;
  url: string;
};

async function responseHtml(page: Page, index: number) {
  return withElement(page, 'body', body => body.nth(index).evaluate(element => element.outerHTML));
}

async function probe(page: Page, id?: string) {
  checkPage(page);
  const selectors = Object.fromEntries(await Promise.all(Object.entries(locators(page)).map(async ([name, locator]) => {
    const matches = await locator.evaluateAll((elements, privateLink) => {
      const first = elements[0];
      return {
        count: elements.length,
        first: first && !privateLink ? {
          tag: first.localName,
          aria_label: first.getAttribute('aria-label'),
          text: (first.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40),
        } : null,
      };
    }, name === 'accountLink');
    return [name, matches];
  })));
  let fixturePath = null;
  if (id && selectors.response.count) {
    const directory = join(runtimeDir, 'fixtures');
    const html = await withElement(page, 'response', response =>
      response.last().evaluate(element => element.outerHTML));
    await mkdir(directory, { recursive: true });
    fixturePath = join(directory, `${id}.captured.html`);
    await writeFile(fixturePath, html, { mode: 0o600 });
  }
  return { selectors, fixture_path: fixturePath };
}

async function list(page: Page, limit: number) {
  const loc = locators(page);
  try {
    await loc.recent.waitFor({ state: 'attached' });
  } catch (error) {
    throw new Error(`Selector recent failed at ${page.url()}: ${errorMessage(error)}`);
  }
  const links = await loc.recentLink.evaluateAll(elements =>
    elements.map(element => ({
      url: (element as HTMLAnchorElement).href,
      title: (element as HTMLElement).innerText.trim(),
    })));
  const seen = new Set<string>();
  return links.flatMap(link => {
    const id = conversationId(link.url);
    if (!id || seen.has(id))
      return [];
    seen.add(id);
    return [{ conversation_id: id, title: link.title }];
  }).slice(0, limit);
}

export function sidecarPath(path: string) {
  const ext = extname(path);
  return !ext || ext.toLowerCase() === '.json' ? path + '.json' : path.slice(0, -ext.length) + '.json';
}

async function reply(page: Page, { index, out }: Input<'reply'>) {
  const result = toMarkdown(await responseHtml(page, index), page.url());
  if (!out)
    return result;
  const path = resolve(out);
  await writeFile(path, result.markdown + '\n');
  await writeFile(sidecarPath(path), JSON.stringify({ doc_links: result.doc_links }, null, 2) + '\n');
  return { ...result, path };
}

export function createHandlers(tabs: Tabs, config: Config) {
  return {
    doctor: () => inspectSession(tabs),
    async delete({ conversation_id }: Input<'delete'>) {
      return useConversation(tabs, conversation_id, page => deleteConversation(page, conversation_id));
    },
    ask: (input: Input<'ask'>) => ask(tabs, input),
    async send(input: Input<'send'>) {
      return useConversation(tabs, input.conversation_id, page => send(page, input));
    },
    async status({ conversation_id }: Input<'status'>): Promise<Status> {
      const current = await tabs.use(conversation_id, observe);
      const sinceSent = await elapsedSeconds(conversation_id, Date.now());
      return {
        conversation_id, state: classify({ ...current, sinceSent }, config.stall_seconds), progress: current.progress,
        elapsed_s: sinceSent, has_reply: (current.last?.bodyLength ?? 0) > 0, url: current.url,
      };
    },
    async reply(input: Input<'reply'>) {
      return useConversation(tabs, input.conversation_id, page => reply(page, input));
    },
    async list({ limit }: Input<'list'>) {
      return tabs.use(undefined, page => list(page, limit));
    },
    async screenshot({ conversation_id, out }: Input<'screenshot'>) {
      const path = resolve(out);
      return useConversation(tabs, conversation_id, async page => {
        try {
          await page.screenshot({ path });
        } catch (error) {
          throw new Error(`Screenshot failed at ${page.url()}: ${errorMessage(error)}`);
        }
        return { path };
      });
    },
    async probe({ conversation_id }: Input<'probe'>) {
      return conversation_id
        ? useConversation(tabs, conversation_id, page => probe(page, conversation_id))
        : tabs.use(undefined, page => probe(page));
    },
  } satisfies { [C in Exclude<Command, 'close'>]: (input: Input<C>) => Promise<unknown> };
}

export type Handlers = ReturnType<typeof createHandlers>;
export type Result<C extends Command> = C extends 'close'
  ? { closed: true } | { closed: false; already_stopped: true }
  : C extends keyof Handlers ? Awaited<ReturnType<Handlers[C]>> : never;
