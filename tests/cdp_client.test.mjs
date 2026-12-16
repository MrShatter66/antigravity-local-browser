import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { CdpClient } from '../src/cdp_client.mjs';

class StubSocket extends EventTarget {
  static OPEN = 1;
  readyState = 0;
  sent = [];

  open() {
    this.readyState = StubSocket.OPEN;
    this.dispatchEvent(new Event('open'));
  }

  send(payload) {
    this.sent.push(JSON.parse(payload));
  }

  receive(message) {
    const data = typeof message === 'string' ? message : JSON.stringify(message);
    this.dispatchEvent(new MessageEvent('message', { data }));
  }

  close(code = 1000, reason = '') {
    this.readyState = 3;
    this.dispatchEvent(Object.assign(new Event('close'), { code, reason }));
  }
}

function newClient(t) {
  const original = globalThis.WebSocket;
  globalThis.WebSocket = StubSocket;
  const client = new CdpClient();
  t.after(() => {
    globalThis.WebSocket = original;
    client.close();
  });
  return client;
}

async function connected(t) {
  const client = newClient(t);
  const opening = client.connect('ws://localhost');
  const socket = client.ws;
  socket.open();
  await opening;
  return { client, socket };
}

test('CDP rejects sends before connection and reports close during handshake', async (t) => {
  const client = newClient(t);
  await assert.rejects(client.send('Browser.getVersion'), /not connected/);
  const opening = client.connect('ws://localhost');
  client.ws.close(1006, 'interrupted');
  await assert.rejects(opening, /closed before opening.*1006.*interrupted/);
  assert.equal(client.isConnected, false);
});

test('CDP timeout removes only the expired command and ignores late or malformed replies', async (t) => {
  const { client, socket } = await connected(t);
  const slow = client.send('Page.enable', {}, undefined, 15);
  const live = client.send('Browser.getVersion');
  const [first, second] = socket.sent;
  assert.ok(!('sessionId' in first));
  await assert.rejects(slow, { code: 'CDP_TIMEOUT', message: /Page.enable.*15ms/ });
  assert.deepEqual([...client.pending.keys()], [second.id]);
  socket.receive('{');
  socket.receive({ id: first.id, result: { stale: true } });
  socket.receive({ id: second.id, result: { product: 'Edge' } });
  assert.deepEqual(await live, { product: 'Edge' });
  assert.equal(client.pending.size, 0);
});

test('CDP routes out-of-order responses by id and preserves protocol error context', async (t) => {
  const { client, socket } = await connected(t);
  const a = randomUUID();
  const b = randomUUID();
  const params = { expression: '42' };
  const success = client.send('Runtime.evaluate', params, a);
  const failure = client.send('Page.navigate', {}, b);
  const [first, second] = socket.sent;
  assert.notEqual(first.id, second.id);
  assert.deepEqual(first, { id: first.id, method: 'Runtime.evaluate', params, sessionId: a });
  assert.equal(second.sessionId, b);
  socket.receive({ id: second.id, sessionId: b, error: { code: -32602, message: 'invalid', data: 'missing url' } });
  await assert.rejects(failure, { cdpCode: -32602, cdpMethod: 'Page.navigate', message: /invalid.*missing url/ });
  socket.receive({ id: first.id, sessionId: a, result: { value: 42 } });
  assert.deepEqual(await success, { value: 42 });
  assert.equal(client.pending.size, 0);
});

test('CDP send cleans up a synchronous socket write failure', async (t) => {
  const { client, socket } = await connected(t);
  socket.send = () => { throw new Error('write failed'); };
  await assert.rejects(client.send('Page.enable'), /write failed/);
  assert.equal(client.pending.size, 0);
});

test('waitForEvent filters by method, session and predicate even after a predicate throws', async (t) => {
  const { client, socket } = await connected(t);
  const method = 'Page.lifecycleEvent';
  const a = randomUUID();
  const b = randomUUID();
  const wait = (id) => client.waitForEvent(method, (params, sessionId) =>
    id === sessionId && params.name.toLowerCase() === 'load', 1000);
  const first = wait(a);
  const second = wait(b);
  const params = { name: 'load' };
  socket.receive({ method: 'Page.other', sessionId: a, params });
  socket.receive({ method, sessionId: a });
  socket.receive({ method, sessionId: a, params: { name: 'init' } });
  socket.receive({ method, sessionId: b, params });
  assert.deepEqual(await second, { params, sessionId: b });
  assert.equal(client.listeners.get(method).size, 1);
  socket.receive({ method, sessionId: a, params });
  assert.deepEqual(await first, { params, sessionId: a });
  assert.equal(client.listeners.size, 0);
  assert.equal(client.closeListeners.size, 0);
});

test('waitForEvent timeout unregisters both listeners', async (t) => {
  const { client, socket } = await connected(t);
  const method = 'Page.loadEventFired';
  const waiting = client.waitForEvent(method, () => false, 15);
  socket.receive({ method });
  await assert.rejects(waiting, /Timed out after 15ms.*Page.loadEventFired/);
  assert.equal(client.listeners.size, 0);
  assert.equal(client.closeListeners.size, 0);
});

test('CDP on and onAny isolate listener exceptions and support unsubscribe', async (t) => {
  const { client, socket } = await connected(t);
  const method = 'Runtime.consoleAPICalled';
  const sessionId = randomUUID();
  const params = { type: 'log' };
  const events = [];
  const fail = () => { throw new Error('listener failed'); };
  client.on(method, fail);
  const off = client.on(method, (...args) => events.push(args));
  client.onAny(fail);
  const offAny = client.onAny((...args) => events.push(args));
  socket.receive({ method, params, sessionId });
  off();
  socket.receive({ method: 'Page.loadEventFired' });
  offAny();
  socket.receive({ method, params, sessionId });
  assert.deepEqual(events, [[params, sessionId], [method, params, sessionId], ['Page.loadEventFired', {}, undefined]]);
});

test('unexpected disconnect rejects every pending command and event waiter', async (t) => {
  const { client, socket } = await connected(t);
  const pending = ['Browser.getVersion', 'Page.enable', 'Runtime.enable'].map((method, i) =>
    assert.rejects(client.send(method, {}, i ? randomUUID() : undefined), {
      code: 'CDP_CLOSED', wsCloseCode: 1006, message: /lost connection/,
    }));
  const waiter = assert.rejects(client.waitForEvent('Page.loadEventFired'), /connection closed.*Page.loadEventFired/);
  socket.close(1006, 'lost connection');
  await Promise.all([...pending, waiter]);
  assert.equal(client.isConnected, false);
  assert.equal(client.pending.size, 0);
  assert.equal(client.listeners.size, 0);
  assert.equal(client.closeListeners.size, 0);
});
