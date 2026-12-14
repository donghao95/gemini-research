import { readFile } from 'node:fs/promises';
import { z } from 'zod';

const id = z.string().regex(/^[A-Za-z0-9_-]+$/, 'Conversation ID may contain only letters, digits, hyphens and underscores.');
const prompt = z.string().regex(/\S/, 'Prompt must not be blank.');
const path = z.string().min(1, 'File path must not be empty.');

export async function readPrompt(text: string | undefined, file: string | undefined) {
  if ((text === undefined) === (file === undefined))
    throw new Error('Provide exactly one of prompt or file.');
  return file === undefined ? text! : await readFile(file, 'utf8');
}

export const commands = {
  doctor: {
    description: 'Check Node.js, configuration, Chrome, the extension and Gemini sign-in. Read issues for setup steps.',
    schema: z.object({}),
  },
  ask: {
    description: 'Start Deep Research or Chat and return a conversation ID for status and reply.',
    schema: z.object({
      prompt,
      mode: z.enum(['task', 'research', 'chat', '任务', '对话']).default('task'),
      model: z.enum(['Neon', 'Hydrogen', 'Carbon']).default('Neon'),
      thinking: z.enum(['low', 'medium', 'high', '低', '中', '高']).default('high'),
    }),
  },
  send: {
    description: 'Send a follow-up or provide requested text in an existing conversation.',
    schema: z.object({ conversation_id: id, prompt }),
  },
  status: {
    description: 'Read progress, elapsed time and state (running, needs_input, done or failed).',
    schema: z.object({ conversation_id: id }),
  },
  reply: {
    description: 'Read a reply as Markdown and extract Google Docs links in doc_links.',
    schema: z.object({
      conversation_id: id,
      index: z.int().default(-1),
      out: path.optional(),
    }),
  },
  list: {
    description: 'List recent conversation IDs and titles from the Gemini sidebar.',
    schema: z.object({ limit: z.int().positive().default(20) }),
  },
  delete: {
    description: 'Delete a Gemini conversation by ID. Use only for conversations you no longer need.',
    schema: z.object({ conversation_id: id }),
  },
  close: {
    description: 'Close the background work tab and stop the browser daemon. Keep saved conversations.',
    schema: z.object({}),
  },
  screenshot: {
    description: 'Save a screenshot of the conversation to a local file.',
    schema: z.object({ conversation_id: id, out: path }),
  },
  probe: {
    description: 'Inspect page selectors and save the last response HTML for a specified conversation.',
    schema: z.object({ conversation_id: id.optional() }),
  },
} as const;

export type Command = keyof typeof commands;
export type Input<C extends Command> = z.output<(typeof commands)[C]['schema']>;
export type AskInput = Input<'ask'>;
export type SendInput = Input<'send'>;

export function isCommand(name: string): name is Command {
  return Object.hasOwn(commands, name);
}

export const waitSchema = commands.status.schema.extend({
  timeout: z.number().positive().optional(),
  interval: z.number().positive().optional(),
});
