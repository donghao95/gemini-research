import { appendFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { configDir, readOptional } from './config.ts';
import type { Asked } from './actions.ts';

type HistoryEntry = Asked & { prompt_first_line: string };
const historyPath = join(configDir, 'history.jsonl');

export async function recordAsk(asked: Asked, prompt: string) {
  const entry: HistoryEntry = { ...asked, prompt_first_line: prompt.split(/\r?\n/, 1)[0] };
  await mkdir(configDir, { recursive: true, mode: 0o700 });
  await appendFile(historyPath, JSON.stringify(entry) + '\n', { mode: 0o600 });
}

export async function elapsedSeconds(id: string, now: number) {
  const history = await readOptional(historyPath);
  const entry = history?.split('\n').filter(Boolean)
    .map(line => JSON.parse(line) as HistoryEntry)
    .findLast(item => item.conversation_id === id);
  return entry ? Math.max(0, Math.floor((now - Date.parse(entry.sent_at)) / 1000)) : null;
}
