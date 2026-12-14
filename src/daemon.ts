import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { errorMessage, loadConfig, loadToken, runtimeDir, SetupError } from './config.ts';
import { Tabs } from './connect.ts';
import { type Command, commands, type Input, isCommand } from './contracts.ts';
import { createHandlers, type Handlers } from './core.ts';

export function ipcEndpoint(runtimeDir: string, platform: NodeJS.Platform = process.platform) {
  if (platform === 'win32')
    return '\\\\.\\pipe\\gemini-research-' + createHash('sha256').update(runtimeDir).digest('hex').slice(0, 12);
  return join(runtimeDir, 'browser.sock');
}

export const socketPath = ipcEndpoint(runtimeDir);

async function dispatch<C extends keyof Handlers>(handlers: Handlers, name: C, params: unknown) {
  const handler = handlers[name] as (input: Input<C>) => Promise<unknown>;
  return handler(commands[name].schema.parse(params) as Input<C>);
}

export async function serve() {
  const config = await loadConfig();
  const token = await loadToken();
  let tabs: Promise<Tabs> | undefined;
  let handlers: Handlers | undefined;
  let queue: Promise<unknown> = Promise.resolve();
  // 空闲 idle_seconds 后退出，关掉工作标签，标签组随之消失。
  let idle: NodeJS.Timeout | undefined;
  const stop = () => {
    clearTimeout(idle);
    server.close();
    server.closeAllConnections();
    void tabs?.then(active => active.close(), () => {});
  };
  const resetIdle = () => {
    clearTimeout(idle);
    idle = setTimeout(stop, config.idle_seconds * 1000);
  };
  const server = createServer(async (request, response) => {
    if (request.method !== 'POST' || !request.url || !isCommand(request.url.slice(1))) {
      response.writeHead(404).end();
      return;
    }
    clearTimeout(idle);
    const name = request.url.slice(1) as Command;
    let connectionFailed = false;
    try {
      const chunks: Buffer[] = [];
      for await (const chunk of request)
        chunks.push(chunk as Buffer);
      const params: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const execute = async () => {
        if (name === 'close') {
          commands.close.schema.parse(params);
          return { closed: true };
        }
        tabs ??= Tabs.connect(config, token, () => server.close());
        try {
          handlers ??= createHandlers(await tabs, config);
        } catch (error) {
          connectionFailed = true;
          throw new SetupError(`Could not connect to the Playwright Extension: ${errorMessage(error)}. Run gemini-research doctor for guided setup.`);
        }
        return dispatch(handlers, name, params);
      };
      const operation = queue.then(execute, execute);
      queue = operation;
      response.setHeader('Content-Type', 'application/json; charset=utf-8');
      const result = await operation;
      response.end(JSON.stringify({ result }), name === 'close' ? stop : undefined);
      if (name === 'close')
        return;
    } catch (error) {
      response.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      response.end(JSON.stringify({ error: errorMessage(error), setup: error instanceof SetupError }), connectionFailed ? stop : undefined);
      if (connectionFailed)
        return;
    }
    resetIdle();
  });
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(socketPath, resolve);
    });
  } catch (error) {
    // 同时起多个 CLI 时，已经监听的进程接收这些命令。
    if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE')
      throw error;
    process.send?.({ ready: true });
    return;
  }

  resetIdle();
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
  process.send?.({ ready: true });
}
