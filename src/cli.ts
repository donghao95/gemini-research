#!/usr/bin/env node
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs, type ParseArgsConfig } from 'node:util';
import { run } from './client.ts';
import { errorMessage, loadConfig, SetupError } from './config.ts';
import { commands, isCommand, readPrompt, waitSchema } from './contracts.ts';
import type { Status } from './core.ts';
import { serve } from './daemon.ts';
import { runDoctor } from './doctor.ts';
import { decideWait, decideWaitPollError } from './state.ts';

const help = {
  doctor: 'doctor',
  ask: 'ask [--mode task|research|chat] [--model Neon|Hydrogen|Carbon] [--thinking low|medium|high] (<prompt> | --file <path>)',
  send: 'send <id> (<prompt> | --file <path>)',
  status: 'status <id>',
  wait: 'wait <id> [--timeout <seconds>] [--interval <seconds>]',
  reply: 'reply <id> [--index <index>] [--out <path>]',
  list: 'list [--limit <count>]',
  delete: 'delete <conversation_id>',
  close: 'close',
  screenshot: 'screenshot <id> --out <path>',
  probe: 'probe [id]',
} as const;

const argumentOptions = {
  doctor: {},
  ask: { file: { type: 'string' }, mode: { type: 'string' }, model: { type: 'string' }, thinking: { type: 'string' } },
  send: { file: { type: 'string' } },
  status: {},
  wait: { timeout: { type: 'string' }, interval: { type: 'string' } },
  reply: { index: { type: 'string' }, out: { type: 'string' } },
  list: { limit: { type: 'string' } },
  delete: {},
  close: {},
  screenshot: { out: { type: 'string' } },
  probe: {},
} as const satisfies Record<keyof typeof help, ParseArgsConfig['options']>;

function printJson(value: unknown) {
  process.stdout.write(JSON.stringify(value) + '\n');
}

function printHelp(name?: keyof typeof help) {
  if (name) {
    process.stdout.write(`Usage: gemini-research ${help[name]}\n`);
    return;
  }
  const lines = Object.entries(help).map(([command, usage]) => {
    const description = isCommand(command) ? commands[command].description
      : 'Poll status until completion, required input, failure or timeout.';
    return `  gemini-research ${usage}\n    ${description}`;
  });
  process.stdout.write(`Use Gemini Web through your signed-in Chrome browser.\n\n${lines.join('\n')}\n\nRun gemini-research <command> --help for usage.\n`);
}

function parsedNumber(value: string | undefined) {
  if (value === undefined)
    return undefined;
  if (!value.trim())
    throw new Error('Numeric arguments must not be empty.');
  return Number(value);
}

async function waitForStatus(input: ReturnType<typeof waitSchema.parse>) {
  const config = await loadConfig();
  const timeout = input.timeout ?? config.wait_timeout;
  const interval = input.interval ?? config.wait_interval;
  const confirmMs = config.done_confirm_seconds * 1000;
  const toleranceMs = config.wait_error_tolerance_seconds * 1000;
  const deadline = performance.now() + timeout * 1000;
  const signal = AbortSignal.timeout(Math.ceil(timeout * 1000));
  let last: Status | undefined;
  let lastPollError: string | undefined;
  let failingSince: number | null = null;
  let doneSince: number | null = null;
  let exitCode: 0 | 1 | 2 | null = null;
  do {
    let status: Status | undefined;
    try {
      status = await run('status', { conversation_id: input.conversation_id }, signal);
    } catch (error) {
      if (error instanceof SetupError)
        throw error;
      if ((error as NodeJS.ErrnoException).code === 'ABORT_ERR')
        break;
      const now = performance.now();
      const failure = decideWaitPollError(true, failingSince, now, toleranceMs);
      failingSince = failure.failingSince;
      lastPollError = errorMessage(error);
      process.stderr.write(JSON.stringify({ poll_error: lastPollError, failing_for_s: failure.failingForSeconds }) + '\n');
      if (failure.giveUp)
        throw error;
    }
    if (status) {
      last = status;
      const now = performance.now();
      failingSince = decideWaitPollError(false, failingSince, now, toleranceMs).failingSince;
      const decision = decideWait(status.state, doneSince, now, confirmMs, deadline);
      doneSince = decision.doneSince;
      exitCode = decision.exitCode;
      if (exitCode !== null)
        break;
    }
    await sleep(Math.max(0, Math.min(interval * 1000, deadline - performance.now())));
  } while (performance.now() < deadline);
  if (!last)
    throw new Error(lastPollError === undefined
      ? 'Timed out before receiving a conversation status.'
      : `Timed out before receiving a conversation status: ${lastPollError}`);
  printJson(last);
  process.exitCode = exitCode ?? 1;
}

async function main(args: string[]) {
  const [name, ...commandArgs] = args;
  if (!name || name === '--help' || name === '-h') {
    printHelp();
    return;
  }
  if (name === '--serve') {
    try {
      await serve();
    } catch (error) {
      process.send?.({ error: errorMessage(error), setup: error instanceof SetupError });
      process.exitCode = 1;
    }
    return;
  }
  if (!Object.hasOwn(help, name))
    throw new Error(`Unknown command ${name}. Run gemini-research --help.`);
  const command = name as keyof typeof help;
  const indexFlag = commandArgs.indexOf('--index');
  const optionEnd = commandArgs.indexOf('--');
  if (command === 'reply' && indexFlag >= 0 && (optionEnd < 0 || indexFlag < optionEnd) &&
      /^-\d+$/.test(commandArgs[indexFlag + 1])) {
    commandArgs.splice(indexFlag, 2, '--index=' + commandArgs[indexFlag + 1]);
  }
  let parsed;
  try {
    parsed = parseArgs({
      args: commandArgs, options: { ...argumentOptions[command], help: { type: 'boolean', short: 'h' } },
      allowPositionals: true,
    });
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    throw new Error(`Invalid arguments (${command}, ${code}). Usage: gemini-research ${help[command]}`);
  }
  const values = parsed.values as Record<string, string | undefined>;
  const [first, second] = parsed.positionals;
  if (values.help) {
    printHelp(command);
    return;
  }
  const maxArgs = command === 'send' ? 2 : ['list', 'doctor', 'close'].includes(command) ? 0 : 1;
  if (parsed.positionals.length > maxArgs)
    throw new Error(`Too many positional arguments. Run gemini-research ${command} --help.`);

  const out = values.out === undefined ? undefined : resolve(values.out);
  switch (command) {
    case 'doctor': {
      const result = await runDoctor();
      printJson(result);
      process.exitCode = result.ok ? 0 : 1;
      return;
    }
    case 'close':
      return printJson(await run('close', {}));
    case 'delete':
      return printJson(await run('delete', commands.delete.schema.parse({ conversation_id: first })));
    case 'ask':
      return printJson(await run('ask', commands.ask.schema.parse({
        prompt: await readPrompt(first, values.file),
        mode: values.mode, model: values.model, thinking: values.thinking,
      })));
    case 'send':
      return printJson(await run('send', commands.send.schema.parse({
        conversation_id: first, prompt: await readPrompt(second, values.file),
      })));
    case 'list':
      return printJson(await run('list', commands.list.schema.parse({ limit: parsedNumber(values.limit) })));
    case 'probe':
      return printJson(await run('probe', commands.probe.schema.parse({ conversation_id: first })));
    case 'wait':
      return waitForStatus(waitSchema.parse({
        conversation_id: first, timeout: parsedNumber(values.timeout), interval: parsedNumber(values.interval),
      }));
    case 'screenshot':
      return printJson(await run('screenshot', commands.screenshot.schema.parse({ conversation_id: first, out })));
    case 'reply': {
      const result = await run('reply', commands.reply.schema.parse({
        conversation_id: first, index: parsedNumber(values.index), out,
      }));
      if ('path' in result) {
        printJson({ path: result.path, doc_links: result.doc_links });
      } else {
        process.stdout.write(result.markdown + '\n');
        process.stderr.write(JSON.stringify({ doc_links: result.doc_links }) + '\n');
      }
      return;
    }
    case 'status':
      return printJson(await run('status', commands.status.schema.parse({ conversation_id: first })));
  }
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  printJson({ error: errorMessage(error) });
  process.exitCode = 1;
}
