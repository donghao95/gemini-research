// 改编自 Microsoft Playwright v1.65.1，版权归 Microsoft Corporation 所有。
// 原文件为 playwright-core 中的 cdpRelay.ts、cdpRelayV2.ts 和 browserModel.ts。
// 根据 Apache-2.0 授权，许可证见 THIRD_PARTY_LICENSES/Playwright.txt。
// 本文件使用进程内 CDP 传输，仅转发本程序创建的标签，并省略浏览器级命令。

import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { ConnectOverCDPTransport } from 'playwright-core';
import { WebSocket, WebSocketServer } from 'ws';
import { type Config, errorMessage } from './config.ts';

const extensionOrigin = 'chrome-extension://mmlmfjhmonkocbjadbfplnigmagldckm';

type TargetInfo = { targetId: string; type: string; url: string };
type DebuggerSource = { tabId: number; sessionId?: string };
type CdpCommand = { id: number; method: string; sessionId?: string; params?: object };
type Reply = { id: number; result?: unknown; error?: string };
type ExtensionEvent =
  | { method: 'extension.initialized'; params: [] }
  | { method: 'chrome.tabs.onRemoved'; params: [number] }
  | { method: 'chrome.debugger.onDetach'; params: [DebuggerSource] }
  | { method: 'chrome.debugger.onEvent'; params: [DebuggerSource, string, object] }
  | { method: 'chrome.tabs.onCreated'; params: unknown[] };

export class Relay implements ConnectOverCDPTransport {
  onmessage?: (message: object) => void;
  onclose?: (reason?: string) => void;
  private readonly ws: WebSocket;
  private nextId = 0;
  private readonly pending = new Map<number, (reply: Reply) => void>();
  private readonly sessions = new Map<string, DebuggerSource>();
  private readonly tabs = new Map<number, TargetInfo>();
  private initialized = false;
  readonly ready: Promise<void>;

  constructor(ws: WebSocket) {
    this.ws = ws;
    this.ready = new Promise<void>((resolve, reject) => {
      ws.on('message', data => {
        const message = JSON.parse(data.toString()) as Reply | ExtensionEvent;
        if ('id' in message) {
          this.pending.get(message.id)?.(message);
          this.pending.delete(message.id);
        } else if (message.method === 'extension.initialized') {
          this.initialized = true;
          resolve();
        } else {
          this.receiveEvent(message);
        }
      });
      ws.on('error', () => ws.terminate());
      ws.once('close', () => {
        const reason = 'Playwright extension disconnected';
        reject(new Error(reason));
        for (const complete of this.pending.values())
          complete({ id: 0, error: reason });
        this.pending.clear();
        this.onclose?.(reason);
      });
    });
  }

  close() {
    this.ws.close();
  }

  send(message: object) {
    const { id, method, sessionId, params } = message as CdpCommand;
    void this.command(method, sessionId, params).then(
      result => this.onmessage?.({ id, sessionId, result }),
      error => this.onmessage?.({ id, sessionId, error: { message: errorMessage(error) } }),
    );
  }

  private extension<T>(method: string, params: unknown[]): Promise<T> {
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, reply => {
        if (reply.error)
          reject(new Error(reply.error));
        else
          resolve(reply.result as T);
      });
      this.ws.send(JSON.stringify({ id, method, params }), error => {
        if (error) {
          this.pending.delete(id);
          reject(error);
        }
      });
    });
  }

  private async command(method: string, sessionId: string | undefined, params: object | undefined) {
    if (method === 'Page.bringToFront')
      return {};
    if (sessionId) {
      const source = this.sessions.get(sessionId);
      if (!source || /cookie/i.test(method))
        throw new Error(`Unsupported CDP command: ${method}`);
      return this.extension('chrome.debugger.sendCommand', [source, method, params]);
    }

    switch (method) {
      case 'Browser.getVersion':
        return { protocolVersion: '1.3', product: 'Chrome/Extension-Bridge', userAgent: 'CDP-Bridge-Server' };
      case 'Target.setAutoAttach':
      case 'Target.getTargetInfo':
        return {};
      case 'Target.createTarget': {
        const { id: tabId } = await this.extension<{ id: number }>('chrome.tabs.create', [
          { url: 'about:blank', active: false },
        ]);
        const source = { tabId };
        await this.extension('chrome.debugger.attach', [source, '1.3']);
        const { targetInfo } = await this.extension<{ targetInfo: TargetInfo }>('chrome.debugger.sendCommand', [
          source, 'Target.getTargetInfo',
        ]);
        const sessionId = `gemini-tab-${tabId}`;
        this.sessions.set(sessionId, source);
        this.tabs.set(tabId, targetInfo);
        this.onmessage?.({
          method: 'Target.attachedToTarget',
          params: { sessionId, targetInfo: { ...targetInfo, attached: true }, waitingForDebugger: false },
        });
        return { targetId: targetInfo.targetId };
      }
      case 'Target.closeTarget': {
        const targetId = (params as { targetId: string }).targetId;
        const owned = [...this.tabs].find(([, target]) => target.targetId === targetId);
        if (!owned)
          return { success: false };
        await this.extension('chrome.tabs.remove', [owned[0]]);
        return { success: true };
      }
      default:
        throw new Error(`Unsupported browser CDP command: ${method}`);
    }
  }

  private receiveEvent(event: Exclude<ExtensionEvent, { method: 'extension.initialized' }>) {
    // 扩展握手时把连接页改成 about:blank 交给本连接，程序用不上，关掉，免得每次连接都留一个空白标签。
    // 不同版本扩展发来的网址可能是连接页或 about:blank；用户拖进本组的标签不碰。
    if (event.method === 'chrome.tabs.onCreated') {
      const [tab] = event.params as [{ id: number; url?: string }];
      const isConnect = tab.url?.startsWith(`${extensionOrigin}/connect.html`);
      const isInitialBlank = !this.initialized && (!tab.url || tab.url === 'about:blank');
      if (isConnect || isInitialBlank)
        void this.extension('chrome.tabs.remove', [tab.id]);
      return;
    }
    if (event.method !== 'chrome.debugger.onEvent') {
      const tabId = event.method === 'chrome.tabs.onRemoved' ? event.params[0] : event.params[0].tabId;
      const target = this.tabs.get(tabId);
      if (target) {
        this.tabs.delete(tabId);
        for (const [id, source] of this.sessions)
          if (source.tabId === tabId)
            this.sessions.delete(id);
        this.onmessage?.({
          method: 'Target.detachedFromTarget',
          params: { sessionId: `gemini-tab-${tabId}`, targetId: target.targetId },
        });
      }
      return;
    }

    const [source, method, params] = event.params;
    if (!this.tabs.has(source.tabId) || /^Network\..*ExtraInfo$/.test(method))
      return;
    const sessionId = source.sessionId ?? `gemini-tab-${source.tabId}`;
    if (!this.sessions.has(sessionId))
      return;
    if (method === 'Target.attachedToTarget') {
      const child = params as { sessionId: string; targetInfo: TargetInfo };
      // 只转发程序标签本身及其子帧、工作线程。弹出的浏览器标签不交给 Playwright。
      if (['page', 'tab'].includes(child.targetInfo.type))
        return;
      this.sessions.set(child.sessionId, { tabId: source.tabId, sessionId: child.sessionId });
    } else if (method === 'Target.detachedFromTarget') {
      this.sessions.delete((params as { sessionId: string }).sessionId);
    }
    this.onmessage?.({ sessionId, method, params });
  }
}

export async function openRelay(config: Config, token: string): Promise<Relay> {
  const executable = config.chrome_executable;
  const pathname = `/extension/${randomUUID()}`;
  const sockets = new WebSocketServer({ noServer: true });
  let timeout: NodeJS.Timeout | undefined;
  const server = createServer((_request, response) => response.writeHead(404).end());
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const { port } = server.address() as AddressInfo;

    const page = new URL(`${extensionOrigin}/connect.html`);
    page.searchParams.set('mcpRelayUrl', `ws://127.0.0.1:${port}${pathname}`);
    page.searchParams.set('client', JSON.stringify({ name: config.tab_group_name }));
    page.searchParams.set('protocolVersion', '2');
    page.searchParams.set('tabGroupTitle', config.tab_group_name);
    page.searchParams.set('background', 'true');
    page.searchParams.set('token', token);

    return await new Promise<Relay>((resolve, reject) => {
      server.on('upgrade', (request, socket, head) => {
        if (request.url !== pathname || request.headers.origin !== extensionOrigin || sockets.clients.size) {
          socket.destroy();
          return;
        }
        sockets.handleUpgrade(request, socket, head, ws => {
          const relay = new Relay(ws);
          void relay.ready.then(() => resolve(relay), reject);
        });
      });

      const chrome = spawn(executable, [
        `--profile-directory=${config.profile_dir_name}`, '--open-in-background', page.href,
      ], { stdio: 'ignore', detached: true });
      chrome.once('error', reject);
      chrome.unref();

      timeout = setTimeout(() => reject(new Error(
        `Playwright extension timed out after ${config.connect_timeout}s (Chrome profile ${config.profile_dir_name})`,
      )), config.connect_timeout * 1000);
    });
  } catch (error) {
    for (const socket of sockets.clients)
      socket.terminate();
    throw error;
  } finally {
    clearTimeout(timeout);
    // 关闭监听端口。已升级的 WebSocket 会维持到扩展或程序主动断开。
    server.close();
  }
}
