export class CdpClient {
  constructor() {
    this.ws = null;
    this.wsEndpoint = null;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
    this.anyListeners = new Set();
    this.closeListeners = new Set();
  }

  get isConnected() {
    return Boolean(this.ws && this.ws.readyState === WebSocket.OPEN);
  }

  async connect(wsEndpoint, { connectTimeoutMs = 10000 } = {}) {
    if (this.ws) {
      this.close();
    }
    this.wsEndpoint = wsEndpoint;

    await new Promise((resolve, reject) => {
      let settled = false;
      const ws = new WebSocket(wsEndpoint);
      this.ws = ws;

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try {
          ws.close();
        } catch {
          // ignore
        }
        reject(new Error(`Timed out after ${connectTimeoutMs}ms connecting to CDP WebSocket: ${wsEndpoint}`));
      }, connectTimeoutMs);

      ws.addEventListener('open', () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      });

      ws.addEventListener('error', () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(new Error(`WebSocket connection error while connecting to ${wsEndpoint}`));
      });

      ws.addEventListener('close', (ev) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(new Error(`WebSocket closed before opening (code=${ev.code}, reason=${ev.reason || 'none'}) for ${wsEndpoint}`));
        }
        this._handleClose(ev);
      });

      ws.addEventListener('message', (ev) => {
        this._handleMessage(ev.data);
      });
    });
  }

  _handleMessage(rawData) {
    let msg;
    try {
      const text = typeof rawData === 'string' ? rawData : String(rawData);
      msg = JSON.parse(text);
    } catch {
      return;
    }

    if (typeof msg.id === 'number') {
      const entry = this.pending.get(msg.id);
      if (!entry) return;
      this.pending.delete(msg.id);
      clearTimeout(entry.timer);
      if (msg.error) {
        const err = new Error(
          `CDP error (${msg.error.code ?? 'unknown'}) in ${entry.method}: ${msg.error.message}${msg.error.data ? ` (${msg.error.data})` : ''}`
        );
        err.cdpCode = msg.error.code;
        err.cdpMethod = entry.method;
        entry.reject(err);
      } else {
        entry.resolve(msg.result ?? {});
      }
      return;
    }

    if (typeof msg.method === 'string') {
      const params = msg.params ?? {};
      const sessionId = msg.sessionId;
      const set = this.listeners.get(msg.method);
      if (set) {
        for (const fn of [...set]) {
          try {
            fn(params, sessionId);
          } catch {
            // isolate listener errors
          }
        }
      }
      for (const fn of [...this.anyListeners]) {
        try {
          fn(msg.method, params, sessionId);
        } catch {
          // isolate listener errors
        }
      }
    }
  }

  _handleClose(ev) {
    const err = new Error(`CDP WebSocket closed (code=${ev?.code ?? 1006}${ev?.reason ? `, reason=${ev.reason}` : ''})`);
    err.code = 'CDP_CLOSED';
    err.wsCloseCode = ev?.code ?? 1006;
    for (const [id, entry] of this.pending.entries()) {
      clearTimeout(entry.timer);
      entry.reject(err);
      this.pending.delete(id);
    }
    this.ws = null;
    for (const fn of [...this.closeListeners]) {
      try {
        fn(ev);
      } catch {
        // ignore
      }
    }
  }

  send(method, params = {}, sessionId = undefined, timeoutMs = 20000) {
    if (!this.isConnected) {
      return Promise.reject(new Error(`Cannot send CDP command "${method}": WebSocket is not connected`));
    }
    const id = this.nextId++;
    const payload = sessionId ? { id, method, params, sessionId } : { id, method, params };

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!this.pending.has(id)) return;
        this.pending.delete(id);
        const err = new Error(`CDP command "${method}" timed out after ${timeoutMs}ms`);
        err.code = 'CDP_TIMEOUT';
        reject(err);
      }, timeoutMs);

      this.pending.set(id, { method, resolve, reject, timer });

      try {
        this.ws.send(JSON.stringify(payload));
      } catch (sendErr) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(sendErr);
      }
    });
  }

  on(eventName, handler) {
    if (!this.listeners.has(eventName)) {
      this.listeners.set(eventName, new Set());
    }
    this.listeners.get(eventName).add(handler);
    return () => this.off(eventName, handler);
  }

  off(eventName, handler) {
    const set = this.listeners.get(eventName);
    if (set) {
      set.delete(handler);
      if (set.size === 0) this.listeners.delete(eventName);
    }
  }

  onAny(handler) {
    this.anyListeners.add(handler);
    return () => this.anyListeners.delete(handler);
  }

  onClose(handler) {
    this.closeListeners.add(handler);
    return () => this.closeListeners.delete(handler);
  }

  waitForEvent(eventName, predicate = () => true, timeoutMs = 15000) {
    return new Promise((resolve, reject) => {
      let done = false;
      const cleanup = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        offEvent();
        offClose();
      };
      const timer = setTimeout(() => {
        cleanup();
        reject(new Error(`Timed out after ${timeoutMs}ms waiting for CDP event "${eventName}"`));
      }, timeoutMs);

      const offEvent = this.on(eventName, (params, sessionId) => {
        try {
          if (predicate(params, sessionId)) {
            cleanup();
            resolve({ params, sessionId });
          }
        } catch {
          // ignore predicate error
        }
      });

      const offClose = this.onClose(() => {
        cleanup();
        reject(new Error(`CDP connection closed while waiting for event "${eventName}"`));
      });
    });
  }

  close() {
    if (this.ws) {
      const ws = this.ws;
      this.ws = null;
      try {
        ws.close();
      } catch {
        // ignore
      }
      this._handleClose({ code: 1000, reason: 'client_close' });
    }
  }
}
