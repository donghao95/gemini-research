import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import type { WebSocket } from 'ws';
import { Relay } from '../src/relay.ts';

class ExtensionSocket extends EventEmitter {
  readonly calls: { id: number; method: string; params: unknown[] }[] = [];

  send(payload: string, complete: (error?: Error) => void) {
    const request = JSON.parse(payload) as (typeof this.calls)[number];
    this.calls.push(request);
    const result = request.method === 'chrome.tabs.create' ? { id: 7 }
      : request.params[1] === 'Target.getTargetInfo'
        ? { targetInfo: { targetId: 'target-7', type: 'page', url: 'about:blank' } }
        : {};
    complete();
    queueMicrotask(() => this.emit('message', JSON.stringify({ id: request.id, result })));
  }

  close() {
    this.emit('close');
  }
}

test('稳定版 Playwright 通过公开 CDP 传输握手，关掉连接页，不碰用户拖进组的标签', async () => {
  const socket = new ExtensionSocket();
  const relay = new Relay(socket as unknown as WebSocket);
  socket.emit('message', JSON.stringify({ method: 'chrome.tabs.onCreated', params: [{
    id: 90, url: 'chrome-extension://mmlmfjhmonkocbjadbfplnigmagldckm/connect.html?protocolVersion=2',
  }] }));
  socket.emit('message', JSON.stringify({ method: 'chrome.tabs.onCreated', params: [{ id: 92, url: 'about:blank' }] }));
  socket.emit('message', JSON.stringify({ method: 'chrome.tabs.onCreated', params: [{ id: 91, url: 'https://example.com/' }] }));
  socket.emit('message', JSON.stringify({ method: 'extension.initialized', params: [] }));
  await relay.ready;
  const browser = await chromium.connectOverCDP(relay, { noDefaults: true, artifactsDir: tmpdir() });
  try {
    assert.equal(browser.contexts().length, 1);
    assert.equal(browser.contexts()[0].pages().length, 0);
    assert.deepEqual(socket.calls.map(call => [call.method, call.params[0]]), [
      ['chrome.tabs.remove', 90],
      ['chrome.tabs.remove', 92],
    ]);
  } finally {
    await browser.close();
  }
});

test('中继只连接自己创建的后台标签，并拒绝读取 Cookie', async () => {
  const socket = new ExtensionSocket();
  const relay = new Relay(socket as unknown as WebSocket);
  socket.emit('message', JSON.stringify({ method: 'extension.initialized', params: [] }));
  const events: object[] = [];
  relay.onmessage = event => events.push(event);
  const result = (command: object) => new Promise<void>(resolve => {
    const original = relay.onmessage!;
    relay.onmessage = event => {
      original(event);
      if ('id' in event)
        resolve();
    };
    relay.send(command);
  });
  await result({ id: 1, method: 'Target.createTarget', params: { url: 'about:blank' } });
  assert.deepEqual(socket.calls.map(call => [call.method, call.params[0]]), [
    ['chrome.tabs.create', { url: 'about:blank', active: false }],
    ['chrome.debugger.attach', { tabId: 7 }],
    ['chrome.debugger.sendCommand', { tabId: 7 }],
  ]);
  assert.equal(events.length, 2);
  for (const tabId of [91, 7]) {
    socket.emit('message', JSON.stringify({
      method: 'chrome.debugger.onEvent',
      params: [{ tabId }, 'Network.requestWillBeSentExtraInfo', {}],
    }));
  }
  socket.emit('message', JSON.stringify({
    method: 'chrome.debugger.onEvent', params: [{ tabId: 91 }, 'Page.frameNavigated', {}],
  }));
  assert.equal(events.length, 2);
  await result({ id: 2, method: 'Network.getCookies', sessionId: 'gemini-tab-7' });
  assert.ok('error' in events[2]);
  assert.equal(socket.calls.length, 3);
  relay.close();
});
