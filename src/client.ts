import { fork } from 'node:child_process';
import { request } from 'node:http';
import { fileURLToPath } from 'node:url';
import { prepareRuntime, SetupError } from './config.ts';
import { type Command, type Input } from './contracts.ts';
import type { Result } from './core.ts';
import { socketPath } from './daemon.ts';

const entrypoint = fileURLToPath(new URL(import.meta.url.endsWith('.ts') ? './cli.ts' : './cli.js', import.meta.url));

async function startDaemon() {
  await prepareRuntime();
  const { DEBUG: _debug, PWDEBUG: _pwDebug, ...env } = process.env;
  const child = fork(entrypoint, ['--serve'], { env, detached: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
  await new Promise<void>((resolve, reject) => {
    child.once('message', (message: { ready?: boolean; error?: string; setup?: boolean }) => {
      child.disconnect();
      child.unref();
      if (message.ready)
        resolve();
      else
        reject(message.setup ? new SetupError(message.error) : new Error(message.error));
    });
    child.once('error', reject);
    child.once('exit', code => reject(new Error(`Browser daemon exited with code ${code}`)));
  });
}

function callDaemon<C extends Command>(name: C, input: Input<C>, signal?: AbortSignal): Promise<Result<C>> {
  return new Promise((resolve, reject) => {
    const req = request({ socketPath, path: '/' + name, method: 'POST', signal }, response => {
      response.setEncoding('utf8');
      let body = '';
      response.on('data', chunk => { body += chunk; });
      response.once('error', reject);
      response.on('end', () => {
        try {
          const envelope = JSON.parse(body) as { result: Result<C> } | { error: string; setup?: boolean };
          if ('error' in envelope)
            reject(envelope.setup ? new SetupError(envelope.error) : new Error(envelope.error));
          else
            resolve(envelope.result);
        } catch (error) {
          reject(error);
        }
      });
    });
    req.once('error', reject);
    req.end(JSON.stringify(input));
  });
}

export async function run<C extends Command>(name: C, input: Input<C>, signal?: AbortSignal): Promise<Result<C>> {
  try {
    return await callDaemon(name, input, signal);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
      throw error;
  }
  if (name === 'close')
    return { closed: false, already_stopped: true } as Result<C>;
  await startDaemon();
  return callDaemon(name, input, signal);
}
