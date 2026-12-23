#!/usr/bin/env node
// antigravity-local-browser v1.1.0 — Standalone zero-dependency CLI & MCP stdio server
if (process.argv.includes("--mcp")) {
  console.log = (...args) => console.error(...args);
}
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { execFileSync, spawn } from 'node:child_process';

// ===== src/browser_finder.mjs =====
function fileExists(filePath) {
  if (!filePath) return false;
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function queryWindowsAppPath(exeName) {
  const keys = [
    `HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\${exeName}`,
    `HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\${exeName}`,
  ];
  for (const key of keys) {
    try {
      const out = execFileSync('reg', ['query', key, '/ve'], {
        encoding: 'utf8',
        timeout: 2000,
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      const match = out.match(/REG_(?:SZ|EXPAND_SZ)\s+(.+)$/im);
      if (match) {
        const candidate = match[1].trim().replace(/^"(.*)"$/, '$1');
        if (fileExists(candidate)) return candidate;
      }
    } catch {
      // ignore missing key
    }
  }
  return null;
}

function findInPath(names) {
  const pathEnv = process.env.PATH || '';
  const dirs = pathEnv.split(path.delimiter).filter(Boolean);
  for (const name of names) {
    for (const dir of dirs) {
      const full = path.join(dir, name);
      if (fileExists(full)) return full;
    }
  }
  return null;
}

function getBrowserVersion(executablePath) {
  if (!executablePath) return null;
  if (process.platform === 'win32') {
    try {
      const dir = path.dirname(executablePath);
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      const verDir = entries
        .filter((e) => e.isDirectory() && /^\d+\.\d+\.\d+\.\d+$/.test(e.name))
        .map((e) => e.name)
        .sort((a, b) => {
          const pa = a.split('.').map(Number);
          const pb = b.split('.').map(Number);
          for (let i = 0; i < 4; i++) {
            if (pa[i] !== pb[i]) return pb[i] - pa[i];
          }
          return 0;
        })[0];
      if (verDir) return verDir;
    } catch {
      // fall through
    }
    return null;
  }
  try {
    const out = execFileSync(executablePath, ['--version'], {
      encoding: 'utf8',
      timeout: 2000,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return out.trim() || null;
  } catch {
    return null;
  }
}

function readDevToolsActivePort(userDataDir) {
  if (!userDataDir) return null;
  const dtFile = path.join(userDataDir, 'DevToolsActivePort');
  try {
    if (!fs.existsSync(dtFile)) return null;
    const raw = fs.readFileSync(dtFile, 'utf8').trim();
    if (!raw) return null;
    const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (lines.length < 2) return null;
    const port = Number.parseInt(lines[0], 10);
    const wsPath = lines[1];
    if (!Number.isInteger(port) || port <= 0 || port > 65535 || !wsPath.startsWith('/')) {
      return null;
    }
    return {
      port,
      wsPath,
      wsEndpoint: `ws://127.0.0.1:${port}${wsPath}`,
      filePath: dtFile,
    };
  } catch {
    return null;
  }
}

function isTcpPortOpen(port, host = '127.0.0.1', timeoutMs = 600) {
  return new Promise((resolve) => {
    if (!Number.isInteger(port) || port <= 0 || port > 65535) {
      resolve(false);
      return;
    }
    const socket = new net.Socket();
    let settled = false;
    const done = (val) => {
      if (settled) return;
      settled = true;
      try {
        socket.destroy();
      } catch {
        // ignore
      }
      resolve(val);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
    try {
      socket.connect(port, host);
    } catch {
      done(false);
    }
  });
}

function findEdgeInfo() {
  const home = os.homedir();
  let candidates = [];
  let defaultUserDataDir = '';

  if (process.platform === 'win32') {
    const pf86 = process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)';
    const pf = process.env.PROGRAMFILES || 'C:\\Program Files';
    const localAppData = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
    candidates = [
      path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(localAppData, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    ];
    defaultUserDataDir = path.join(localAppData, 'Microsoft', 'Edge', 'User Data');
  } else if (process.platform === 'darwin') {
    candidates = ['/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'];
    defaultUserDataDir = path.join(home, 'Library', 'Application Support', 'Microsoft Edge');
  } else {
    defaultUserDataDir = path.join(home, '.config', 'microsoft-edge');
  }

  let executablePath = candidates.find(fileExists) || null;
  if (!executablePath && process.platform === 'win32') {
    executablePath = queryWindowsAppPath('msedge.exe');
  }
  if (!executablePath && process.platform !== 'win32' && process.platform !== 'darwin') {
    executablePath = findInPath(['microsoft-edge', 'microsoft-edge-stable', 'microsoft-edge-beta', 'microsoft-edge-dev']);
  }

  return {
    browser: 'edge',
    installed: Boolean(executablePath),
    executablePath,
    version: getBrowserVersion(executablePath),
    defaultUserDataDir,
    devToolsActivePort: readDevToolsActivePort(defaultUserDataDir),
  };
}

function findChromeInfo() {
  const home = os.homedir();
  let candidates = [];
  let defaultUserDataDir = '';

  if (process.platform === 'win32') {
    const pf = process.env.PROGRAMFILES || 'C:\\Program Files';
    const pf86 = process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)';
    const localAppData = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
    candidates = [
      path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(localAppData, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    ];
    defaultUserDataDir = path.join(localAppData, 'Google', 'Chrome', 'User Data');
  } else if (process.platform === 'darwin') {
    candidates = ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'];
    defaultUserDataDir = path.join(home, 'Library', 'Application Support', 'Google', 'Chrome');
  } else {
    defaultUserDataDir = path.join(home, '.config', 'google-chrome');
  }

  let executablePath = candidates.find(fileExists) || null;
  if (!executablePath && process.platform === 'win32') {
    executablePath = queryWindowsAppPath('chrome.exe');
  }
  if (!executablePath && process.platform !== 'win32' && process.platform !== 'darwin') {
    executablePath = findInPath(['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser']);
  }

  return {
    browser: 'chrome',
    installed: Boolean(executablePath),
    executablePath,
    version: getBrowserVersion(executablePath),
    defaultUserDataDir,
    devToolsActivePort: readDevToolsActivePort(defaultUserDataDir),
  };
}

async function detectBrowsers() {
  const edge = findEdgeInfo();
  const chrome = findChromeInfo();

  for (const info of [edge, chrome]) {
    if (info.devToolsActivePort) {
      info.devToolsActivePort.listening = await isTcpPortOpen(info.devToolsActivePort.port);
    }
  }

  return { edge, chrome };
}

async function resolveBrowserChoice(requested = 'auto', customExecutablePath = null) {
  const normalized = String(requested || 'auto').trim().toLowerCase();
  const detected = await detectBrowsers();

  if (customExecutablePath) {
    if (!fileExists(customExecutablePath)) {
      throw new Error(`Custom browser executable not found: ${customExecutablePath}`);
    }
    const inferred = normalized === 'chrome' || /chrome/i.test(path.basename(customExecutablePath)) ? 'chrome' : 'edge';
    return {
      browser: inferred,
      executablePath: customExecutablePath,
      defaultUserDataDir: detected[inferred]?.defaultUserDataDir || null,
      devToolsActivePort: detected[inferred]?.devToolsActivePort || null,
      detected,
    };
  }

  if (normalized === 'edge' || normalized === 'msedge') {
    if (!detected.edge.installed) {
      throw new Error('Microsoft Edge is not installed or could not be located on this machine. You can pass executablePath explicitly or use browser: "chrome".');
    }
    return { ...detected.edge, detected };
  }

  if (normalized === 'chrome' || normalized === 'google-chrome' || normalized === 'chromium') {
    if (!detected.chrome.installed) {
      throw new Error('Google Chrome is not installed or could not be located on this machine. You can pass executablePath explicitly or use browser: "edge".');
    }
    return { ...detected.chrome, detected };
  }

  // auto selection
  const envDefault = String(process.env.LOCAL_BROWSER_DEFAULT || '').trim().toLowerCase();
  if (envDefault === 'chrome' && detected.chrome.installed) {
    return { ...detected.chrome, detected };
  }
  if ((envDefault === 'edge' || envDefault === 'msedge') && detected.edge.installed) {
    return { ...detected.edge, detected };
  }
  if (detected.edge.installed) {
    return { ...detected.edge, detected };
  }
  if (detected.chrome.installed) {
    return { ...detected.chrome, detected };
  }

  throw new Error('Neither Microsoft Edge nor Google Chrome was found on this machine. Please install Edge or Chrome, or pass executablePath explicitly.');
}

// ===== src/key_definitions.mjs =====
const MODIFIER_BITS = {
  alt: 1,
  control: 2,
  ctrl: 2,
  meta: 4,
  cmd: 4,
  command: 4,
  win: 4,
  super: 4,
  shift: 8,
};

const KEY_DEFINITIONS = {
  enter: { key: 'Enter', code: 'Enter', keyCode: 13, text: '\r' },
  return: { key: 'Enter', code: 'Enter', keyCode: 13, text: '\r' },
  tab: { key: 'Tab', code: 'Tab', keyCode: 9 },
  escape: { key: 'Escape', code: 'Escape', keyCode: 27 },
  esc: { key: 'Escape', code: 'Escape', keyCode: 27 },
  backspace: { key: 'Backspace', code: 'Backspace', keyCode: 8 },
  delete: { key: 'Delete', code: 'Delete', keyCode: 46 },
  del: { key: 'Delete', code: 'Delete', keyCode: 46 },
  space: { key: ' ', code: 'Space', keyCode: 32, text: ' ' },
  ' ': { key: ' ', code: 'Space', keyCode: 32, text: ' ' },
  arrowup: { key: 'ArrowUp', code: 'ArrowUp', keyCode: 38 },
  up: { key: 'ArrowUp', code: 'ArrowUp', keyCode: 38 },
  arrowdown: { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40 },
  down: { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40 },
  arrowleft: { key: 'ArrowLeft', code: 'ArrowLeft', keyCode: 37 },
  left: { key: 'ArrowLeft', code: 'ArrowLeft', keyCode: 37 },
  arrowright: { key: 'ArrowRight', code: 'ArrowRight', keyCode: 39 },
  right: { key: 'ArrowRight', code: 'ArrowRight', keyCode: 39 },
  home: { key: 'Home', code: 'Home', keyCode: 36 },
  end: { key: 'End', code: 'End', keyCode: 35 },
  pageup: { key: 'PageUp', code: 'PageUp', keyCode: 33 },
  pagedown: { key: 'PageDown', code: 'PageDown', keyCode: 34 },
  insert: { key: 'Insert', code: 'Insert', keyCode: 45 },
  f1: { key: 'F1', code: 'F1', keyCode: 112 },
  f2: { key: 'F2', code: 'F2', keyCode: 113 },
  f3: { key: 'F3', code: 'F3', keyCode: 114 },
  f4: { key: 'F4', code: 'F4', keyCode: 115 },
  f5: { key: 'F5', code: 'F5', keyCode: 116 },
  f6: { key: 'F6', code: 'F6', keyCode: 117 },
  f7: { key: 'F7', code: 'F7', keyCode: 118 },
  f8: { key: 'F8', code: 'F8', keyCode: 119 },
  f9: { key: 'F9', code: 'F9', keyCode: 120 },
  f10: { key: 'F10', code: 'F10', keyCode: 121 },
  f11: { key: 'F11', code: 'F11', keyCode: 122 },
  f12: { key: 'F12', code: 'F12', keyCode: 123 },
  control: { key: 'Control', code: 'ControlLeft', keyCode: 17 },
  ctrl: { key: 'Control', code: 'ControlLeft', keyCode: 17 },
  alt: { key: 'Alt', code: 'AltLeft', keyCode: 18 },
  shift: { key: 'Shift', code: 'ShiftLeft', keyCode: 16 },
  meta: { key: 'Meta', code: 'MetaLeft', keyCode: 91 },
};

const PUNCTUATION = {
  '-': { code: 'Minus', keyCode: 189 },
  '=': { code: 'Equal', keyCode: 187 },
  '[': { code: 'BracketLeft', keyCode: 219 },
  ']': { code: 'BracketRight', keyCode: 221 },
  '\\': { code: 'Backslash', keyCode: 220 },
  ';': { code: 'Semicolon', keyCode: 186 },
  "'": { code: 'Quote', keyCode: 222 },
  ',': { code: 'Comma', keyCode: 188 },
  '.': { code: 'Period', keyCode: 190 },
  '/': { code: 'Slash', keyCode: 191 },
  '`': { code: 'Backquote', keyCode: 192 },
};

function resolveSingleKey(rawKey, modifiersMask = 0) {
  if (!rawKey) {
    throw new Error('Key name must not be empty');
  }
  const trimmed = rawKey === ' ' ? ' ' : rawKey.trim();
  const lower = trimmed.toLowerCase();

  if (KEY_DEFINITIONS[lower]) {
    const def = KEY_DEFINITIONS[lower];
    return {
      key: def.key,
      code: def.code,
      windowsVirtualKeyCode: def.keyCode,
      nativeVirtualKeyCode: def.keyCode,
      text: modifiersMask & (MODIFIER_BITS.control | MODIFIER_BITS.alt | MODIFIER_BITS.meta) ? undefined : def.text,
    };
  }

  if (trimmed.length === 1) {
    const ch = trimmed;
    const upper = ch.toUpperCase();
    const codePoint = upper.charCodeAt(0);
    let code = '';
    let keyCode = codePoint;
    if (codePoint >= 65 && codePoint <= 90) {
      code = `Key${upper}`;
      keyCode = codePoint;
    } else if (codePoint >= 48 && codePoint <= 57) {
      code = `Digit${ch}`;
      keyCode = codePoint;
    } else if (PUNCTUATION[ch]) {
      code = PUNCTUATION[ch].code;
      keyCode = PUNCTUATION[ch].keyCode;
    }
    const hasCmdModifier = Boolean(modifiersMask & (MODIFIER_BITS.control | MODIFIER_BITS.alt | MODIFIER_BITS.meta));
    const effectiveKey = modifiersMask & MODIFIER_BITS.shift && codePoint >= 65 && codePoint <= 90 ? upper : ch;
    return {
      key: effectiveKey,
      code,
      windowsVirtualKeyCode: keyCode,
      nativeVirtualKeyCode: keyCode,
      text: hasCmdModifier ? undefined : effectiveKey,
    };
  }

  return {
    key: trimmed,
    code: trimmed,
    windowsVirtualKeyCode: 0,
    nativeVirtualKeyCode: 0,
    text: undefined,
  };
}

function parseModifiersList(modifiers) {
  let mask = 0;
  if (!Array.isArray(modifiers)) return mask;
  for (const mod of modifiers) {
    const bit = MODIFIER_BITS[String(mod || '').trim().toLowerCase()];
    if (bit) mask |= bit;
  }
  return mask;
}

function parseKeyCombo(comboStr) {
  if (typeof comboStr !== 'string' || !comboStr.length) {
    throw new Error('key combo must be a non-empty string');
  }

  // Handle literal "+" or literal Space " " key
  if (comboStr === '+' || comboStr === ' ') {
    return {
      modifiers: 0,
      modifierKeys: [],
      ...resolveSingleKey(comboStr, 0),
    };
  }

  const parts = comboStr.split('+').map((p) => (p === '' ? '+' : p === ' ' ? ' ' : p.trim()));
  let modifiers = 0;
  const modifierKeys = [];
  let mainPart = null;

  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    const lower = part.toLowerCase();
    const isLast = i === parts.length - 1;
    if (!isLast && MODIFIER_BITS[lower]) {
      const bit = MODIFIER_BITS[lower];
      if (!(modifiers & bit)) {
        modifiers |= bit;
        modifierKeys.push(resolveSingleKey(lower, 0));
      }
    } else if (isLast) {
      mainPart = part;
    } else {
      throw new Error(`Unknown modifier key "${part}" in combo "${comboStr}"`);
    }
  }

  const mainKey = resolveSingleKey(mainPart, modifiers);
  return {
    modifiers,
    modifierKeys,
    ...mainKey,
  };
}

// ===== src/cdp_client.mjs =====
class CdpClient {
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

// ===== src/dom_injected.mjs =====
const SHARED_HELPERS = `
function ensureState() {
  if (!window.__agyBrowserState) {
    window.__agyBrowserState = {
      refs: new Map(),
      counter: 0,
    };
  }
  return window.__agyBrowserState;
}

function getFrameOffset(doc) {
  let ox = 0;
  let oy = 0;
  let win = doc && doc.defaultView;
  let guard = 0;
  while (win && win !== window && guard < 12) {
    guard++;
    try {
      const fe = win.frameElement;
      if (!fe) break;
      const r = fe.getBoundingClientRect();
      const cs = fe.ownerDocument.defaultView.getComputedStyle(fe);
      ox += r.left + (parseFloat(cs.borderLeftWidth) || 0) + (parseFloat(cs.paddingLeft) || 0);
      oy += r.top + (parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.paddingTop) || 0);
      win = fe.ownerDocument.defaultView;
    } catch {
      break;
    }
  }
  return { ox, oy };
}

function getElementViewportRect(el) {
  const { ox, oy } = getFrameOffset(el.ownerDocument);
  const rects = el.getClientRects ? Array.from(el.getClientRects()) : [];
  const validRect = rects.find((r) => r.width > 0.5 && r.height > 0.5) || el.getBoundingClientRect();
  return {
    x: Math.round(validRect.left + ox),
    y: Math.round(validRect.top + oy),
    pageX: Math.round(validRect.left + ox + window.scrollX),
    pageY: Math.round(validRect.top + oy + window.scrollY),
    width: Math.round(validRect.width),
    height: Math.round(validRect.height),
    cx: Math.round(validRect.left + ox + validRect.width / 2),
    cy: Math.round(validRect.top + oy + validRect.height / 2),
  };
}

function isElementVisible(el) {
  if (!el || el.nodeType !== 1) return false;
  if (el.id === '__agy_som_overlay__') return false;
  const win = el.ownerDocument && el.ownerDocument.defaultView;
  if (!win) return false;
  const style = win.getComputedStyle(el);
  if (!style) return false;
  if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return false;
  if (parseFloat(style.opacity) === 0) return false;
  const rect = el.getBoundingClientRect();
  if (rect.width <= 0.5 && rect.height <= 0.5) return false;
  return true;
}

function getAccessibleLabel(el) {
  const ariaLabel = el.getAttribute('aria-label');
  if (ariaLabel && ariaLabel.trim()) return ariaLabel.trim();
  const labelledBy = el.getAttribute('aria-labelledby');
  if (labelledBy && el.ownerDocument) {
    const parts = labelledBy
      .split(/\\s+/)
      .map((id) => {
        const node = el.ownerDocument.getElementById(id);
        return node ? (node.innerText || node.textContent || '').trim() : '';
      })
      .filter(Boolean);
    if (parts.length) return parts.join(' ');
  }
  if (el.id && el.ownerDocument) {
    try {
      const labelEl = el.ownerDocument.querySelector('label[for="' + CSS.escape(el.id) + '"]');
      if (labelEl) {
        const txt = (labelEl.innerText || labelEl.textContent || '').trim();
        if (txt) return txt;
      }
    } catch {
      // ignore
    }
  }
  const wrappingLabel = el.closest ? el.closest('label') : null;
  if (wrappingLabel && wrappingLabel !== el) {
    const txt = (wrappingLabel.innerText || wrappingLabel.textContent || '').trim();
    if (txt) return txt;
  }
  const placeholder = el.getAttribute('placeholder');
  if (placeholder && placeholder.trim()) return placeholder.trim();
  const title = el.getAttribute('title');
  if (title && title.trim()) return title.trim();
  const alt = el.getAttribute('alt');
  if (alt && alt.trim()) return alt.trim();
  return '';
}

function compactText(str, maxLen = 100) {
  const s = String(str || '').replace(/\\s+/g, ' ').trim();
  return s.length > maxLen ? s.slice(0, maxLen - 1) + '…' : s;
}

const INTERACTIVE_ROLES = new Set([
  'button', 'link', 'textbox', 'checkbox', 'radio', 'switch',
  'combobox', 'menuitem', 'menuitemcheckbox', 'menuitemradio',
  'tab', 'option', 'searchbox', 'slider', 'spinbutton', 'treeitem'
]);

function getImplicitRole(el) {
  const explicit = (el.getAttribute && el.getAttribute('role') || '').trim().toLowerCase();
  if (explicit) return explicit;
  const tag = (el.tagName || '').toLowerCase();
  if (tag === 'button') return 'button';
  if (tag === 'a' && el.hasAttribute('href')) return 'link';
  if (tag === 'textarea') return 'textbox';
  if (tag === 'select') return 'combobox';
  if (tag === 'option') return 'option';
  if (/^h[1-6]$/.test(tag)) return 'heading';
  if (tag === 'input') {
    const t = (el.getAttribute('type') || 'text').toLowerCase();
    if (t === 'button' || t === 'submit' || t === 'reset') return 'button';
    if (t === 'checkbox') return 'checkbox';
    if (t === 'radio') return 'radio';
    if (t === 'search') return 'searchbox';
    if (t === 'range') return 'slider';
    if (t === 'number') return 'spinbutton';
    return 'textbox';
  }
  if (el.isContentEditable) return 'textbox';
  return '';
}

function isInteractiveElement(el) {
  if (!el || el.nodeType !== 1) return false;
  const tag = el.tagName.toLowerCase();
  if (tag === 'button' || tag === 'input' || tag === 'textarea' || tag === 'select' || tag === 'summary') {
    return true;
  }
  if (tag === 'a' && (el.hasAttribute('href') || el.hasAttribute('onclick') || el.getAttribute('role') === 'button')) {
    return true;
  }
  if (el.isContentEditable && (!el.parentElement || !el.parentElement.isContentEditable)) return true;
  const role = (el.getAttribute('role') || '').toLowerCase();
  if (INTERACTIVE_ROLES.has(role)) return true;
  if (el.hasAttribute('onclick')) return true;
  const tabIndexAttr = el.getAttribute('tabindex');
  if (tabIndexAttr !== null && Number.parseInt(tabIndexAttr, 10) >= 0) return true;
  const win = el.ownerDocument && el.ownerDocument.defaultView;
  if (win && (tag === 'div' || tag === 'span' || tag === 'li' || tag === 'label' || tag === 'svg' || tag === 'img')) {
    const cs = win.getComputedStyle(el);
    if (cs && cs.cursor === 'pointer') {
      const parentCs = el.parentElement ? win.getComputedStyle(el.parentElement) : null;
      if (!parentCs || parentCs.cursor !== 'pointer') {
        return true;
      }
    }
  }
  return false;
}

function collectAllElements(rootNode, out = [], includeIframes = true) {
  if (!rootNode) return out;
  const children = rootNode.children || [];
  for (let i = 0; i < children.length; i++) {
    const el = children[i];
    if (el.id === '__agy_som_overlay__') continue;
    out.push(el);
    if (el.shadowRoot) {
      collectAllElements(el.shadowRoot, out, includeIframes);
    }
    if (includeIframes && el.tagName && el.tagName.toLowerCase() === 'iframe') {
      try {
        if (el.contentDocument && el.contentDocument.documentElement) {
          collectAllElements(el.contentDocument.documentElement, out, includeIframes);
        }
      } catch {
        // cross-origin iframe
      }
    }
    collectAllElements(el, out, includeIframes);
  }
  return out;
}

function querySelectorShadowAware(selector, root = document) {
  if (!selector) return [];
  const parts = selector.split('>>>').map((p) => p.trim()).filter(Boolean);
  if (parts.length === 1) {
    try {
      const direct = Array.from(root.querySelectorAll(parts[0]));
      if (direct.length > 0) return direct;
    } catch {
      return [];
    }
    // Also search inside open shadow roots and same-origin iframes
    const found = [];
    const all = collectAllElements(root === document ? document.documentElement : root, [], true);
    for (const el of all) {
      if (el.shadowRoot) {
        try {
          found.push(...Array.from(el.shadowRoot.querySelectorAll(parts[0])));
        } catch {
          // ignore
        }
      }
      if (el.tagName && el.tagName.toLowerCase() === 'iframe') {
        try {
          if (el.contentDocument) {
            found.push(...Array.from(el.contentDocument.querySelectorAll(parts[0])));
          }
        } catch {
          // ignore
        }
      }
    }
    return found;
  }

  let currentRoots = [root];
  for (let idx = 0; idx < parts.length; idx++) {
    const seg = parts[idx];
    const nextMatches = [];
    for (const r of currentRoots) {
      try {
        nextMatches.push(...Array.from(r.querySelectorAll(seg)));
      } catch {
        // ignore
      }
    }
    if (idx === parts.length - 1) return nextMatches;
    const nextRoots = [];
    for (const m of nextMatches) {
      if (m.shadowRoot) nextRoots.push(m.shadowRoot);
      if (m.tagName && m.tagName.toLowerCase() === 'iframe') {
        try {
          if (m.contentDocument) nextRoots.push(m.contentDocument);
        } catch {
          // ignore
        }
      }
    }
    currentRoots = nextRoots;
  }
  return [];
}

function findElementByLocator(locator) {
  const state = ensureState();
  const nth = Number.isInteger(locator.nth) && locator.nth >= 0 ? locator.nth : 0;

  if (locator.ref) {
    const entry = state.refs.get(String(locator.ref).trim());
    const el = entry ? entry.deref() : null;
    if (el && el.isConnected) return el;
    return null;
  }

  if (locator.selector) {
    const matches = querySelectorShadowAware(locator.selector, document);
    if (!matches.length) return null;
    if (locator.preferVisible !== false) {
      const visible = matches.filter(isElementVisible);
      if (visible[nth]) return visible[nth];
    }
    return matches[nth] || null;
  }

  if (locator.xpath) {
    const evalXPathInDoc = (doc) => {
      const out = [];
      try {
        const snap = doc.evaluate(
          locator.xpath,
          doc,
          null,
          XPathResult.ORDERED_NODE_SNAPSHOT_TYPE,
          null
        );
        for (let i = 0; i < snap.snapshotLength; i++) {
          const node = snap.snapshotItem(i);
          if (node && node.nodeType === 1) out.push(node);
        }
      } catch {
        // ignore invalid xpath on doc
      }
      return out;
    };
    const matches = evalXPathInDoc(document);
    if (matches[nth]) return matches[nth];
    const all = collectAllElements(document.documentElement, [], true);
    for (const el of all) {
      if (el.tagName && el.tagName.toLowerCase() === 'iframe') {
        try {
          if (el.contentDocument) {
            matches.push(...evalXPathInDoc(el.contentDocument));
          }
        } catch {
          // cross-origin iframe
        }
      }
    }
    return matches[nth] || null;
  }

  if (locator.role || locator.text) {
    const wantRole = locator.role ? String(locator.role).trim().toLowerCase() : '';
    const needle = locator.text ? String(locator.text).trim() : '';
    const needleLower = needle.toLowerCase();
    const exact = Boolean(locator.exact);
    const all = collectAllElements(document.documentElement, [], true).filter(isElementVisible);
    const matchesText = (el) => {
      if (!needle) return true;
      const candidates = [
        (el.innerText || '').trim(),
        getAccessibleLabel(el),
        typeof el.value === 'string' ? el.value.trim() : '',
      ].filter(Boolean);
      return candidates.some((c) => {
        if (exact) return c === needle;
        return c.toLowerCase().includes(needleLower);
      });
    };

    if (wantRole) {
      const roleMatches = all.filter((el) => getImplicitRole(el) === wantRole && matchesText(el));
      return roleMatches[nth] || null;
    }

    const interactiveMatches = all.filter((el) => isInteractiveElement(el) && matchesText(el));
    if (interactiveMatches[nth]) return interactiveMatches[nth];

    // Prefer leaf-most elements when matching non-interactive text
    const generalMatches = all.filter(matchesText);
    const leafMatches = generalMatches.filter(
      (el) => !Array.from(el.children || []).some((ch) => isElementVisible(ch) && matchesText(ch))
    );
    const pool = leafMatches.length ? leafMatches : generalMatches;
    return pool[nth] || null;
  }

  return null;
}
`;

const REMOVE_OVERLAY_EXPRESSION = `(() => {
  const existing = document.getElementById('__agy_som_overlay__');
  if (existing) existing.remove();
  return true;
})()`;

function buildSnapshotExpression({
  mode = 'interactive',
  rootSelector = null,
  maxChars = 24000,
  annotate = false,
} = {}) {
  const opts = JSON.stringify({ mode, rootSelector, maxChars, annotate });
  return `(() => {
    ${SHARED_HELPERS}
    const opts = ${opts};
    const state = ensureState();
    state.refs = new Map();
    state.counter = 0;

    const existingOverlay = document.getElementById('__agy_som_overlay__');
    if (existingOverlay) existingOverlay.remove();

    const rootEl = opts.rootSelector
      ? querySelectorShadowAware(opts.rootSelector, document)[0]
      : document.documentElement;
    if (!rootEl) {
      return { error: 'Root selector not found: ' + opts.rootSelector };
    }

    const header = {
      title: document.title || '',
      url: location.href,
      viewport: { width: window.innerWidth, height: window.innerHeight },
      scroll: {
        x: Math.round(window.scrollX),
        y: Math.round(window.scrollY),
        width: document.documentElement.scrollWidth,
        height: document.documentElement.scrollHeight,
      },
    };

    if (opts.mode === 'html') {
      const html = (rootEl.outerHTML || '').slice(0, opts.maxChars);
      return { ...header, mode: 'html', interactiveCount: 0, text: html, elements: [] };
    }

    if (opts.mode === 'text') {
      const rawText = (rootEl === document.documentElement && document.body ? document.body.innerText : rootEl.innerText) || '';
      return {
        ...header,
        mode: 'text',
        interactiveCount: 0,
        text: rawText.slice(0, opts.maxChars),
        elements: [],
      };
    }

    const allElements = [rootEl, ...collectAllElements(rootEl, [], true)];
    const interactive = [];
    const headings = [];
    const seen = new Set();

    for (const el of allElements) {
      if (seen.has(el)) continue;
      seen.add(el);
      if (!isElementVisible(el)) continue;

      const tag = el.tagName.toLowerCase();
      if (/^h[1-6]$/.test(tag)) {
        const txt = compactText(el.innerText || el.textContent || '', 120);
        if (txt) headings.push(tag.toUpperCase() + ': ' + txt);
      }

      if (!isInteractiveElement(el)) continue;

      const ref = 'e' + (++state.counter);
      state.refs.set(ref, new WeakRef(el));

      const rect = getElementViewportRect(el);
      const role = el.getAttribute('role') || '';
      const type = tag === 'input' ? (el.getAttribute('type') || 'text').toLowerCase() : '';
      const label = compactText(getAccessibleLabel(el), 90);
      const text = compactText(el.innerText || (tag === 'input' && (type === 'button' || type === 'submit') ? el.value : '') || '', 90);
      const ariaPressed = el.getAttribute('aria-pressed');
      const ariaExpanded = el.getAttribute('aria-expanded');
      const ariaSelected = el.getAttribute('aria-selected');
      const ariaChecked = el.getAttribute('aria-checked');
      const ariaCurrent = el.getAttribute('aria-current');
      const item = {
        ref,
        tag,
        ...(type ? { type } : {}),
        ...(role ? { role } : {}),
        ...(label && label !== text ? { label } : {}),
        ...(text ? { text } : {}),
        ...(tag === 'a' && el.getAttribute('href') ? { href: compactText(el.getAttribute('href'), 120) } : {}),
        ...(el.disabled || el.getAttribute('aria-disabled') === 'true' ? { disabled: true } : {}),
        ...(ariaPressed !== null ? { pressed: ariaPressed } : {}),
        ...(ariaExpanded !== null ? { expanded: ariaExpanded } : {}),
        ...(ariaSelected !== null ? { selected: ariaSelected } : {}),
        ...(ariaChecked !== null ? { ariaChecked } : {}),
        ...(ariaCurrent && ariaCurrent !== 'false' ? { current: ariaCurrent } : {}),
        ...(el.ownerDocument !== document ? { inIframe: true } : {}),
        ...(el.getRootNode && el.getRootNode().nodeType === 11 && el.getRootNode().host ? { inShadowDom: true } : {}),
        rect,
      };

      if (tag === 'input' || tag === 'textarea') {
        if (type === 'checkbox' || type === 'radio') {
          item.checked = Boolean(el.checked);
        } else if (type === 'password') {
          item.value = el.value ? '***' : '';
        } else if (type !== 'button' && type !== 'submit') {
          item.value = compactText(el.value || '', 80);
        }
        const ph = el.getAttribute('placeholder');
        if (ph) item.placeholder = compactText(ph, 60);
      } else if (tag === 'select') {
        item.value = el.value;
        item.options = Array.from(el.options || []).slice(0, 20).map((o) => ({
          value: o.value,
          label: compactText(o.text, 50),
          selected: o.selected,
        }));
      } else if (el.isContentEditable) {
        item.contentEditable = true;
        item.value = compactText(el.innerText || '', 80);
      }

      interactive.push(item);
    }

    if (opts.annotate) {
      const overlay = document.createElement('div');
      overlay.id = '__agy_som_overlay__';
      overlay.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647;overflow:hidden;';
      for (const item of interactive) {
        const r = item.rect;
        if (r.x + r.width < 0 || r.y + r.height < 0 || r.x > window.innerWidth || r.y > window.innerHeight) {
          continue;
        }
        const box = document.createElement('div');
        box.style.cssText =
          'position:fixed;left:' + r.x + 'px;top:' + r.y + 'px;width:' + Math.max(r.width, 8) + 'px;height:' + Math.max(r.height, 8) +
          'px;border:1.5px solid #ef4444;box-sizing:border-box;pointer-events:none;';
        const badge = document.createElement('span');
        badge.textContent = item.ref;
        badge.style.cssText =
          'position:absolute;left:-1px;top:-15px;background:#ef4444;color:#ffffff;font:700 10px/12px ui-monospace,Consolas,monospace;padding:1px 4px;border-radius:3px;white-space:nowrap;box-shadow:0 1px 2px rgba(0,0,0,0.4);';
        if (r.y < 18) badge.style.top = '0px';
        box.appendChild(badge);
        overlay.appendChild(box);
      }
      (document.body || document.documentElement).appendChild(overlay);
    }

    const lines = [];
    lines.push('Page: ' + (header.title || '(untitled)'));
    lines.push('URL: ' + header.url);
    lines.push('Viewport: ' + header.viewport.width + 'x' + header.viewport.height +
      ' | Scroll: (' + header.scroll.x + ',' + header.scroll.y + ') / (' + header.scroll.width + 'x' + header.scroll.height + ')');

    if (headings.length) {
      lines.push('');
      lines.push('Headings:');
      for (const h of headings.slice(0, 20)) lines.push('  - ' + h);
    }

    lines.push('');
    lines.push('Interactive Elements (' + interactive.length + '):');
    for (const it of interactive) {
      const tagDesc = it.tag + (it.type ? '[type=' + it.type + ']' : '') + (it.role ? '[role=' + it.role + ']' : '');
      const attrs = [];
      if (it.label) attrs.push('label=' + JSON.stringify(it.label));
      if (it.text) attrs.push(JSON.stringify(it.text));
      if (it.placeholder) attrs.push('placeholder=' + JSON.stringify(it.placeholder));
      if (typeof it.value === 'string' && it.value.length > 0) attrs.push('value=' + JSON.stringify(it.value));
      if (typeof it.checked === 'boolean') attrs.push('checked=' + it.checked);
      else if (it.ariaChecked !== undefined) attrs.push('checked=' + it.ariaChecked);
      if (it.pressed !== undefined) attrs.push('pressed=' + it.pressed);
      if (it.expanded !== undefined) attrs.push('expanded=' + it.expanded);
      if (it.selected !== undefined) attrs.push('selected=' + it.selected);
      if (it.current !== undefined) attrs.push('current=' + it.current);
      if (it.disabled) attrs.push('disabled');
      if (it.href) attrs.push('href=' + JSON.stringify(it.href));
      if (it.options) attrs.push('options=[' + it.options.map((o) => (o.selected ? '*' : '') + o.value + ':' + o.label).join(', ') + ']');
      if (it.inShadowDom) attrs.push('[shadow]');
      if (it.inIframe) attrs.push('[iframe]');
      lines.push('  [' + it.ref + '] <' + tagDesc + '> ' + attrs.join(' ') + ' @(' + it.rect.cx + ',' + it.rect.cy + ')');
    }

    const bodyText = ((rootEl === document.documentElement && document.body ? document.body.innerText : rootEl.innerText) || '').trim();
    if (bodyText) {
      const limit = opts.mode === 'full' ? Math.max(4000, opts.maxChars - lines.join('\\n').length - 100) : 2500;
      if (limit > 100) {
        lines.push('');
        lines.push(opts.mode === 'full' ? 'Page Text:' : 'Visible Text Excerpt:');
        lines.push(bodyText.slice(0, limit));
      }
    }

    let formatted = lines.join('\\n');
    if (formatted.length > opts.maxChars) {
      formatted = formatted.slice(0, opts.maxChars - 30) + '\\n... [truncated]';
    }

    return {
      ...header,
      mode: opts.mode,
      interactiveCount: interactive.length,
      text: formatted,
      elements: interactive,
    };
  })()`;
}

function buildResolveTargetExpression(locator = {}) {
  const locJson = JSON.stringify(locator);
  return `(() => {
    ${SHARED_HELPERS}
    const locator = ${locJson};
    const el = findElementByLocator(locator);
    if (!el) {
      return { found: false, reason: 'No element matched locator: ' + JSON.stringify(locator) };
    }
    if (locator.scrollIntoView !== false && el.scrollIntoView) {
      try {
        el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      } catch {
        el.scrollIntoView();
      }
    }
    if (locator.focus) {
      try { el.focus(); } catch {}
    }
    if (locator.jsClick) {
      try { el.click(); } catch {}
    }
    const rect = getElementViewportRect(el);
    return {
      found: true,
      x: rect.cx,
      y: rect.cy,
      rect,
      tag: el.tagName.toLowerCase(),
      type: el.tagName.toLowerCase() === 'input' ? (el.getAttribute('type') || 'text').toLowerCase() : '',
      isContentEditable: Boolean(el.isContentEditable),
      text: compactText(el.innerText || el.value || getAccessibleLabel(el), 100),
    };
  })()`;
}

function buildLocateElementObjectExpression(locator = {}) {
  const locJson = JSON.stringify({ ...locator, preferVisible: false });
  return `(() => {
    ${SHARED_HELPERS}
    const locator = ${locJson};
    return findElementByLocator(locator);
  })()`;
}

function buildPrepareInputExpression(locator = {}, { clear = true } = {}) {
  const locJson = JSON.stringify(locator);
  const clearFlag = Boolean(clear);
  return `(() => {
    ${SHARED_HELPERS}
    const locator = ${locJson};
    const el = (locator.ref || locator.selector || locator.role || locator.text || locator.xpath)
      ? findElementByLocator(locator)
      : document.activeElement;
    if (!el || el === document.body) {
      return { found: false, reason: 'No target input element found or focused' };
    }
    if (el.scrollIntoView) {
      try { el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' }); } catch {}
    }
    try { el.focus(); } catch {}
    const tag = el.tagName.toLowerCase();
    const rect = getElementViewportRect(el);

    if (${clearFlag}) {
      if (tag === 'input' || tag === 'textarea') {
        const proto = tag === 'textarea'
          ? el.ownerDocument.defaultView.HTMLTextAreaElement.prototype
          : el.ownerDocument.defaultView.HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
        if (setter) setter.call(el, '');
        else el.value = '';
        el.dispatchEvent(new Event('input', { bubbles: true }));
      } else if (el.isContentEditable) {
        const win = el.ownerDocument.defaultView;
        const sel = win.getSelection();
        const range = el.ownerDocument.createRange();
        range.selectNodeContents(el);
        sel.removeAllRanges();
        sel.addRange(range);
        el.textContent = '';
        el.dispatchEvent(new Event('input', { bubbles: true }));
      }
    }

    return {
      found: true,
      x: rect.cx,
      y: rect.cy,
      tag,
      type: tag === 'input' ? (el.getAttribute('type') || 'text').toLowerCase() : '',
      isContentEditable: Boolean(el.isContentEditable),
    };
  })()`;
}

function buildVerifyOrSetInputExpression(locator = {}, value = '') {
  const locJson = JSON.stringify(locator);
  const valJson = JSON.stringify(String(value));
  return `(() => {
    ${SHARED_HELPERS}
    const locator = ${locJson};
    const expected = ${valJson};
    const el = (locator.ref || locator.selector || locator.role || locator.text || locator.xpath)
      ? findElementByLocator(locator)
      : document.activeElement;
    if (!el) return { ok: false };
    const tag = el.tagName.toLowerCase();
    if (tag === 'input' || tag === 'textarea') {
      if (el.value !== expected) {
        const proto = tag === 'textarea'
          ? el.ownerDocument.defaultView.HTMLTextAreaElement.prototype
          : el.ownerDocument.defaultView.HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
        if (setter) setter.call(el, expected);
        else el.value = expected;
        el.dispatchEvent(new Event('input', { bubbles: true }));
      }
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return { ok: true, value: el.value };
    }
    if (el.isContentEditable) {
      if ((el.innerText || '').trim() !== expected.trim()) {
        el.textContent = expected;
      }
      el.dispatchEvent(new InputEvent('input', { bubbles: true }));
      return { ok: true, value: el.innerText };
    }
    return { ok: true };
  })()`;
}

function buildSelectExpression(locator = {}, { values, labels, indices } = {}) {
  const locJson = JSON.stringify(locator);
  const optsJson = JSON.stringify({ values, labels, indices });
  return `(() => {
    ${SHARED_HELPERS}
    const locator = ${locJson};
    const opts = ${optsJson};
    const el = findElementByLocator(locator);
    if (!el) return { found: false, reason: 'Select element not found' };
    if (el.tagName.toLowerCase() !== 'select') {
      return { found: false, reason: 'Matched element is <' + el.tagName.toLowerCase() + '>, expected <select>' };
    }
    const options = Array.from(el.options || []);
    const selected = [];
    const wantValues = Array.isArray(opts.values) ? new Set(opts.values.map(String)) : null;
    const wantLabels = Array.isArray(opts.labels) ? new Set(opts.labels.map((s) => String(s).trim().toLowerCase())) : null;
    const wantIndices = Array.isArray(opts.indices) ? new Set(opts.indices.map(Number)) : null;

    for (let i = 0; i < options.length; i++) {
      const opt = options[i];
      let match = false;
      if (wantValues && wantValues.has(opt.value)) match = true;
      if (wantLabels && wantLabels.has(opt.text.trim().toLowerCase())) match = true;
      if (wantIndices && wantIndices.has(i)) match = true;
      if (el.multiple) {
        opt.selected = match;
      } else if (match && selected.length === 0) {
        el.selectedIndex = i;
      }
      if (match) selected.push({ index: i, value: opt.value, label: opt.text.trim() });
    }
    if (selected.length === 0) {
      return { found: true, matched: false, reason: 'No <option> matched requested values/labels/indices' };
    }
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return { found: true, matched: true, selected, value: el.value };
  })()`;
}

function buildScrollExpression(locator = null, { direction = 'down', amount = 600 } = {}) {
  const locJson = JSON.stringify(locator);
  const optsJson = JSON.stringify({ direction, amount });
  return `(() => {
    ${SHARED_HELPERS}
    const locator = ${locJson};
    const opts = ${optsJson};
    const target = locator && (locator.ref || locator.selector || locator.role || locator.text || locator.xpath)
      ? findElementByLocator(locator)
      : null;

    if (opts.direction === 'into_view') {
      if (!target) return { ok: false, reason: 'Target element not found for into_view' };
      target.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      return { ok: true, rect: getElementViewportRect(target) };
    }

    const scroller = target || document.scrollingElement || document.documentElement;
    const dx = opts.direction === 'left' ? -opts.amount : opts.direction === 'right' ? opts.amount : 0;
    const dy = opts.direction === 'up' ? -opts.amount : opts.direction === 'down' ? opts.amount : 0;

    if (opts.direction === 'top') {
      scroller.scrollTop = 0;
    } else if (opts.direction === 'bottom') {
      scroller.scrollTop = scroller.scrollHeight;
    } else {
      scroller.scrollBy(dx, dy);
    }

    return {
      ok: true,
      scrollLeft: Math.round(scroller.scrollLeft),
      scrollTop: Math.round(scroller.scrollTop),
      scrollWidth: scroller.scrollWidth,
      scrollHeight: scroller.scrollHeight,
    };
  })()`;
}

function buildHtml5DragExpression(fromLocator, toLocator) {
  const fromJson = JSON.stringify(fromLocator);
  const toJson = JSON.stringify(toLocator);
  return `(() => {
    ${SHARED_HELPERS}
    const src = findElementByLocator(${fromJson});
    const dst = findElementByLocator(${toJson});
    if (!src || !dst) return { ok: false, reason: 'Source or target element not found for HTML5 drag' };
    const dt = new DataTransfer();
    src.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }));
    dst.dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: dt }));
    dst.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
    dst.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
    src.dispatchEvent(new DragEvent('dragend', { bubbles: true, cancelable: true, dataTransfer: dt }));
    return { ok: true };
  })()`;
}

function buildWaitSelectorExpression(selector) {
  const selJson = JSON.stringify(selector);
  return `(() => {
    ${SHARED_HELPERS}
    const matches = querySelectorShadowAware(${selJson}, document);
    if (!matches.length) return { attached: false, visible: false };
    const visible = matches.some(isElementVisible);
    return { attached: true, visible };
  })()`;
}

// ===== src/browser_manager.mjs =====
const RING_CAP = 300;
const INLINE_IMAGE_MAX_BASE64 = 720_000;

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function pushBounded(arr, item, cap = RING_CAP) {
  arr.push(item);
  if (arr.length > cap) {
    arr.splice(0, arr.length - cap);
  }
}

function normalizeUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return 'about:blank';
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(s)) return s;
  if (/^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/|$)/i.test(s)) {
    return `http://${s}`;
  }
  return `https://${s}`;
}

function resolveDataDir(rawDataDir) {
  if (rawDataDir && typeof rawDataDir === 'string' && !rawDataDir.trim().startsWith('${')) {
    return path.resolve(rawDataDir.trim());
  }
  return path.join(os.homedir(), '.gemini', 'antigravity', 'plugin_data', 'local-browser');
}

function formatTimestamp() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

class BrowserManager {
  constructor({ dataDir = null } = {}) {
    this.dataDir = resolveDataDir(dataDir);
    this.profilesDir = path.join(this.dataDir, 'profiles');
    this.screenshotsDir = path.join(this.dataDir, 'screenshots');
    this.downloadsDir = path.join(this.dataDir, 'downloads');
    this.sessionFile = path.join(this.dataDir, 'session.json');

    fs.mkdirSync(this.profilesDir, { recursive: true });
    fs.mkdirSync(this.screenshotsDir, { recursive: true });
    fs.mkdirSync(this.downloadsDir, { recursive: true });

    this.cdp = new CdpClient();
    this.connection = null; // { mode, browser, executablePath, userDataDir, wsEndpoint, pid, product }
    this.activeTargetId = null;
    this.sessions = new Map(); // targetId -> { sessionId, targetId, consoleLogs, networkRequests, networkOrder, inFlightIds, lastNetworkActivityAt, dialogs, pendingDialog }
    this.sessionToTarget = new Map(); // sessionId -> targetId
    this.downloads = new Map(); // guid -> { guid, url, suggestedFilename, state, receivedBytes, totalBytes, filePath, startedAt, completedAt }
    this.downloadOrder = [];
    this.dialogPolicy = 'auto_dismiss'; // 'auto_dismiss' | 'auto_accept' | 'manual'
    this.nextDialogAction = null; // { accept: boolean, promptText?: string }
    this._cdpListenersAttached = false;
  }

  _saveSessionFile() {
    if (!this.connection) return;
    const payload = {
      mode: this.connection.mode,
      browser: this.connection.browser,
      executablePath: this.connection.executablePath || null,
      userDataDir: this.connection.userDataDir || null,
      wsEndpoint: this.connection.wsEndpoint,
      pid: this.connection.pid || null,
      product: this.connection.product || null,
      activeTargetId: this.activeTargetId || null,
      updatedAt: new Date().toISOString(),
    };
    try {
      fs.writeFileSync(this.sessionFile, JSON.stringify(payload, null, 2), 'utf8');
    } catch {
      // non-fatal
    }
  }

  _clearSessionFile() {
    try {
      if (fs.existsSync(this.sessionFile)) fs.unlinkSync(this.sessionFile);
    } catch {
      // ignore
    }
  }

  _readSessionFile() {
    try {
      if (!fs.existsSync(this.sessionFile)) return null;
      return JSON.parse(fs.readFileSync(this.sessionFile, 'utf8'));
    } catch {
      return null;
    }
  }

  _resetSessionState() {
    this.sessions.clear();
    this.sessionToTarget.clear();
  }

  _attachCdpGlobalListeners() {
    if (this._cdpListenersAttached) return;
    this._cdpListenersAttached = true;

    this.cdp.onClose(() => {
      this._resetSessionState();
      this.connection = null;
    });

    this.cdp.on('Target.detachedFromTarget', (params) => {
      const sid = params.sessionId;
      const tid = this.sessionToTarget.get(sid);
      if (tid) {
        this.sessionToTarget.delete(sid);
        this.sessions.delete(tid);
      }
    });

    this.cdp.on('Runtime.consoleAPICalled', (params, sessionId) => {
      const state = this._getSessionStateBySid(sessionId);
      if (!state) return;
      const args = (params.args || []).map((a) => {
        if ('value' in a) return typeof a.value === 'string' ? a.value : JSON.stringify(a.value);
        return a.description || a.unserializableValue || `[${a.type}]`;
      });
      pushBounded(state.consoleLogs, {
        timestamp: new Date().toISOString(),
        level: params.type || 'log',
        text: args.join(' '),
        source: 'console',
      });
    });

    this.cdp.on('Runtime.exceptionThrown', (params, sessionId) => {
      const state = this._getSessionStateBySid(sessionId);
      if (!state) return;
      const details = params.exceptionDetails || {};
      const desc = details.exception?.description || details.text || 'Uncaught exception';
      pushBounded(state.consoleLogs, {
        timestamp: new Date().toISOString(),
        level: 'error',
        text: desc,
        url: details.url || undefined,
        lineNumber: details.lineNumber,
        source: 'exception',
      });
    });

    this.cdp.on('Log.entryAdded', (params, sessionId) => {
      const state = this._getSessionStateBySid(sessionId);
      if (!state) return;
      const entry = params.entry || {};
      pushBounded(state.consoleLogs, {
        timestamp: new Date().toISOString(),
        level: entry.level || 'info',
        text: entry.text || '',
        url: entry.url || undefined,
        source: entry.source || 'log',
      });
    });

    this.cdp.on('Network.requestWillBeSent', (params, sessionId) => {
      const state = this._getSessionStateBySid(sessionId);
      if (!state) return;
      state.inFlightIds.add(params.requestId);
      state.lastNetworkActivityAt = Date.now();
      const rec = {
        requestId: params.requestId,
        url: params.request?.url || '',
        method: params.request?.method || 'GET',
        resourceType: params.type || 'Other',
        status: null,
        statusText: '',
        mimeType: '',
        failed: false,
        errorText: '',
        startedAt: new Date().toISOString(),
      };
      state.networkRequests.set(params.requestId, rec);
      state.networkOrder.push(params.requestId);
      if (state.networkOrder.length > RING_CAP) {
        const oldest = state.networkOrder.shift();
        state.networkRequests.delete(oldest);
      }
    });

    this.cdp.on('Network.responseReceived', (params, sessionId) => {
      const state = this._getSessionStateBySid(sessionId);
      if (!state) return;
      state.lastNetworkActivityAt = Date.now();
      const rec = state.networkRequests.get(params.requestId);
      if (rec && params.response) {
        rec.status = params.response.status;
        rec.statusText = params.response.statusText || '';
        rec.mimeType = params.response.mimeType || '';
      }
    });

    this.cdp.on('Network.loadingFinished', (params, sessionId) => {
      const state = this._getSessionStateBySid(sessionId);
      if (!state) return;
      state.inFlightIds.delete(params.requestId);
      state.lastNetworkActivityAt = Date.now();
      const rec = state.networkRequests.get(params.requestId);
      if (rec) rec.encodedDataLength = params.encodedDataLength;
    });

    this.cdp.on('Network.loadingFailed', (params, sessionId) => {
      const state = this._getSessionStateBySid(sessionId);
      if (!state) return;
      state.inFlightIds.delete(params.requestId);
      state.lastNetworkActivityAt = Date.now();
      const rec = state.networkRequests.get(params.requestId);
      if (rec) {
        rec.failed = true;
        rec.errorText = params.errorText || 'Failed';
      }
    });

    this.cdp.on('Page.javascriptDialogOpening', (params, sessionId) => {
      const state = this._getSessionStateBySid(sessionId);
      if (!state) return;
      const record = {
        timestamp: new Date().toISOString(),
        type: params.type || 'alert',
        message: params.message || '',
        defaultPrompt: params.defaultPrompt || '',
        url: params.url || '',
        handled: false,
        action: null,
      };
      pushBounded(state.dialogs, record, 100);
      state.pendingDialog = record;

      let decision = null;
      if (this.nextDialogAction) {
        decision = this.nextDialogAction;
        this.nextDialogAction = null;
      } else if (this.dialogPolicy === 'auto_accept') {
        decision = { accept: true, promptText: params.defaultPrompt || '' };
      } else if (this.dialogPolicy === 'auto_dismiss') {
        const accept = params.type === 'alert' || params.type === 'beforeunload';
        decision = { accept, promptText: '' };
      }

      if (decision) {
        const handleParams = { accept: Boolean(decision.accept) };
        if (decision.accept && params.type === 'prompt' && typeof decision.promptText === 'string') {
          handleParams.promptText = decision.promptText;
        }
        this.cdp
          .send('Page.handleJavaScriptDialog', handleParams, sessionId, 5000)
          .then(() => {
            record.handled = true;
            record.action = decision.accept ? 'accepted' : 'dismissed';
            if (state.pendingDialog === record) state.pendingDialog = null;
          })
          .catch(() => {
            // ignore if already dismissed
          });
      }
    });

    this.cdp.on('Page.javascriptDialogClosed', (_params, sessionId) => {
      const state = this._getSessionStateBySid(sessionId);
      if (state) state.pendingDialog = null;
    });

    const onDownloadBegin = (params) => {
      const guid = params.guid || `dl-${Date.now()}`;
      const suggested = params.suggestedFilename || 'download';
      const entry = {
        guid,
        url: params.url || '',
        suggestedFilename: suggested,
        state: 'inProgress',
        receivedBytes: 0,
        totalBytes: 0,
        filePath: path.join(this.downloadsDir, suggested),
        startedAt: new Date().toISOString(),
        completedAt: null,
      };
      this.downloads.set(guid, entry);
      this.downloadOrder.push(guid);
      if (this.downloadOrder.length > 100) {
        const old = this.downloadOrder.shift();
        this.downloads.delete(old);
      }
    };

    const onDownloadProgress = (params) => {
      const entry = this.downloads.get(params.guid);
      if (!entry) return;
      entry.receivedBytes = params.receivedBytes ?? entry.receivedBytes;
      entry.totalBytes = params.totalBytes ?? entry.totalBytes;
      entry.state = params.state || entry.state;
      if (params.filePath) {
        entry.filePath = params.filePath;
      }
      if (entry.state === 'completed' || entry.state === 'canceled') {
        entry.completedAt = new Date().toISOString();
        if (!fs.existsSync(entry.filePath)) {
          const fallback = path.join(this.downloadsDir, entry.suggestedFilename);
          if (fs.existsSync(fallback)) entry.filePath = fallback;
        }
      }
    };

    this.cdp.on('Browser.downloadWillBegin', onDownloadBegin);
    this.cdp.on('Browser.downloadProgress', onDownloadProgress);
    this.cdp.on('Page.downloadWillBegin', onDownloadBegin);
    this.cdp.on('Page.downloadProgress', onDownloadProgress);
  }

  _getSessionStateBySid(sessionId) {
    const tid = this.sessionToTarget.get(sessionId);
    if (!tid) return null;
    return this.sessions.get(tid) || null;
  }

  async _tryReconnectSavedSession() {
    if (this.cdp.isConnected && this.connection) return true;
    const saved = this._readSessionFile();
    if (!saved || !saved.wsEndpoint) return false;

    try {
      this._attachCdpGlobalListeners();
      await this.cdp.connect(saved.wsEndpoint, { connectTimeoutMs: 1500 });
      const ver = await this.cdp.send('Browser.getVersion', {}, undefined, 1500);
      this.connection = {
        mode: saved.mode || 'managed',
        browser: saved.browser || 'edge',
        executablePath: saved.executablePath || null,
        userDataDir: saved.userDataDir || null,
        wsEndpoint: saved.wsEndpoint,
        pid: saved.pid || null,
        product: ver.product || saved.product || 'Chromium',
      };
      this.activeTargetId = saved.activeTargetId || null;
      await this._configureDownloadBehavior();
      return true;
    } catch {
      this.cdp.close();
      return false;
    }
  }

  async _configureDownloadBehavior() {
    if (!this.cdp.isConnected) return;
    fs.mkdirSync(this.downloadsDir, { recursive: true });
    try {
      await this.cdp.send(
        'Browser.setDownloadBehavior',
        {
          behavior: 'allowAndName',
          downloadPath: this.downloadsDir,
          eventsEnabled: true,
        },
        undefined,
        5000
      );
    } catch {
      try {
        await this.cdp.send(
          'Browser.setDownloadBehavior',
          {
            behavior: 'allow',
            downloadPath: this.downloadsDir,
            eventsEnabled: true,
          },
          undefined,
          5000
        );
      } catch {
        // ignore on targets not supporting Browser.setDownloadBehavior
      }
    }
  }

  async _resolveAttachEndpoint({ browser = 'auto', wsEndpoint = null, port = null, userDataDir = null } = {}) {
    if (wsEndpoint) {
      return { wsEndpoint, browser: browser === 'auto' ? 'edge' : browser, userDataDir };
    }

    const detected = await detectBrowsers();

    if (port) {
      // 1. Try classic HTTP /json/version endpoint first
      try {
        const res = await fetch(`http://127.0.0.1:${port}/json/version`, {
          signal: AbortSignal.timeout(1500),
        });
        if (res.ok) {
          const json = await res.json();
          if (json.webSocketDebuggerUrl) {
            return {
              wsEndpoint: json.webSocketDebuggerUrl,
              browser: /edg/i.test(json.Browser || '') ? 'edge' : 'chrome',
              userDataDir,
            };
          }
        }
      } catch {
        // fall through to DevToolsActivePort (Chromium/Edge 144+ returns HTTP 404 on /json/version)
      }

      // 2. Fallback: look for DevToolsActivePort matching requested port
      const dirsToCheck = [
        userDataDir,
        browser === 'chrome' ? detected.chrome.defaultUserDataDir : detected.edge.defaultUserDataDir,
        browser === 'chrome' ? detected.edge.defaultUserDataDir : detected.chrome.defaultUserDataDir,
      ].filter(Boolean);

      for (const dir of dirsToCheck) {
        const dt = readDevToolsActivePort(dir);
        if (dt && dt.port === Number(port)) {
          const open = await isTcpPortOpen(dt.port);
          if (open) {
            return {
              wsEndpoint: dt.wsEndpoint,
              browser: dir.toLowerCase().includes('chrome') ? 'chrome' : 'edge',
              userDataDir: dir,
            };
          }
        }
      }

      throw new Error(
        `Unable to attach to local browser on port ${port}: HTTP /json/version did not return a WebSocket URL and no listening DevToolsActivePort matched port ${port}.`
      );
    }

    // 3. Auto-discover from userDataDir or default browser User Data DevToolsActivePort
    const candidates = [];
    if (userDataDir) {
      candidates.push({ browser: browser === 'auto' ? 'edge' : browser, dir: userDataDir });
    } else if (browser === 'chrome') {
      candidates.push({ browser: 'chrome', dir: detected.chrome.defaultUserDataDir });
    } else if (browser === 'edge' || browser === 'msedge') {
      candidates.push({ browser: 'edge', dir: detected.edge.defaultUserDataDir });
    } else {
      candidates.push({ browser: 'edge', dir: detected.edge.defaultUserDataDir });
      candidates.push({ browser: 'chrome', dir: detected.chrome.defaultUserDataDir });
    }

    for (const c of candidates) {
      const dt = readDevToolsActivePort(c.dir);
      if (dt && (await isTcpPortOpen(dt.port))) {
        return { wsEndpoint: dt.wsEndpoint, browser: c.browser, userDataDir: c.dir };
      }
    }

    throw new Error(
      '未检测到正在监听远程调试端口的本地 Edge / Chrome 浏览器。\n' +
        '解决方案：\n' +
        '1. 推荐直接使用默认模式 mode: "managed"（自动启动独立持久化的本地 Edge/Chrome 窗口，无需手动开启调试端口或弹窗确认）；\n' +
        '2. 或在本地浏览器地址栏打开 edge://inspect/#remote-debugging（Chrome 为 chrome://inspect/#remote-debugging）启用远程调试后重试 attach 模式；\n' +
        '3. 或手动以 --remote-debugging-port=9222 --user-data-dir=<目录> 启动浏览器后传入 port: 9222。'
    );
  }

  async launch(opts = {}) {
    const mode = opts.mode || (opts.wsEndpoint || opts.port ? 'attach' : 'managed');

    if (mode === 'attach') {
      if (this.cdp.isConnected) this.cdp.close();
      this._resetSessionState();
      this._attachCdpGlobalListeners();

      const resolved = await this._resolveAttachEndpoint({
        browser: opts.browser || 'auto',
        wsEndpoint: opts.wsEndpoint || null,
        port: opts.port || null,
        userDataDir: opts.userDataDir || null,
      });

      const attachTimeoutMs = Math.max(5000, Number(opts.connectTimeoutMs) || 60000);
      try {
        await this.cdp.connect(resolved.wsEndpoint, { connectTimeoutMs: attachTimeoutMs });
        const ver = await this.cdp.send('Browser.getVersion', {}, undefined, attachTimeoutMs);
        this.connection = {
          mode: 'attach',
          browser: /edg/i.test(ver.product || '') ? 'edge' : resolved.browser,
          executablePath: null,
          userDataDir: resolved.userDataDir || null,
          wsEndpoint: resolved.wsEndpoint,
          pid: null,
          product: ver.product || 'Chromium',
        };
      } catch (err) {
        this.cdp.close();
        throw new Error(
          `连接本地已运行浏览器失败（${err.message}）。\n` +
            `请检查：\n` +
            `1. Edge/Chrome 144+ 首次 attach 默认配置时，浏览器窗口会弹出「是否允许远程调试？/ Allow remote debugging?」，请点击「允许 / Allow」后重试；\n` +
            `2. 确认已在 edge://inspect/#remote-debugging 或 chrome://inspect/#remote-debugging 中启用远程调试；\n` +
            `3. 或直接改用 mode: "managed" 启动受控持久化本地窗口（零弹窗确认）。`
        );
      }

      await this._configureDownloadBehavior();
      const pages = await this.listPageTargets();
      if (pages.length === 0) {
        const created = await this.cdp.send('Target.createTarget', { url: normalizeUrl(opts.startUrl || 'about:blank') });
        this.activeTargetId = created.targetId;
      } else {
        this.activeTargetId = pages[0].targetId;
      }
      await this.ensurePageSession(this.activeTargetId);
      this._saveSessionFile();
      return this.status();
    }

    // Managed mode
    const choice = await resolveBrowserChoice(opts.browser || 'auto', opts.executablePath || null);
    const profileName = String(opts.profileName || 'default').replace(/[^a-zA-Z0-9._-]/g, '_');
    const profileDir = opts.userDataDir
      ? path.resolve(opts.userDataDir)
      : path.join(this.profilesDir, choice.browser, profileName);

    if (!opts.forceRestart) {
      const reconnected = await this._tryReconnectSavedSession();
      if (
        reconnected &&
        this.connection &&
        this.connection.mode === 'managed' &&
        this.connection.browser === choice.browser &&
        path.resolve(this.connection.userDataDir || '') === path.resolve(profileDir)
      ) {
        const pages = await this.listPageTargets();
        if (pages.length === 0) {
          const created = await this.cdp.send('Target.createTarget', { url: normalizeUrl(opts.startUrl || 'about:blank') });
          this.activeTargetId = created.targetId;
        } else if (!this.activeTargetId || !pages.some((p) => p.targetId === this.activeTargetId)) {
          this.activeTargetId = pages[0].targetId;
        }
        await this.ensurePageSession(this.activeTargetId);
        if (opts.startUrl) {
          await this.navigate({ url: opts.startUrl });
        }
        return this.status();
      }
    }

    if (this.cdp.isConnected) {
      if (opts.forceRestart && this.connection?.mode === 'managed') {
        try {
          await this.cdp.send('Browser.close', {}, undefined, 3000);
        } catch {
          // ignore
        }
      }
      this.cdp.close();
    }
    this._resetSessionState();
    this._attachCdpGlobalListeners();

    fs.mkdirSync(profileDir, { recursive: true });
    // Remove stale DevToolsActivePort before launch so we strictly detect the new instance
    const dtFile = path.join(profileDir, 'DevToolsActivePort');
    try {
      if (fs.existsSync(dtFile)) fs.unlinkSync(dtFile);
    } catch {
      // ignore
    }

    const headless = Boolean(opts.headless);
    const width = Number(opts.windowWidth) || 1366;
    const height = Number(opts.windowHeight) || 900;
    const args = [
      '--remote-debugging-port=0',
      `--user-data-dir=${profileDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-timer-throttling',
      '--disable-backgrounding-occluded-windows',
      `--window-size=${width},${height}`,
    ];
    if (headless) {
      args.push('--headless=new');
    }
    if (opts.proxyServer) {
      args.push(`--proxy-server=${opts.proxyServer}`);
    }
    if (opts.ignoreHTTPSErrors) {
      args.push('--ignore-certificate-errors');
    }
    if (Array.isArray(opts.extraArgs)) {
      for (const a of opts.extraArgs) {
        if (typeof a === 'string' && a.trim()) args.push(a.trim());
      }
    }
    args.push(normalizeUrl(opts.startUrl || 'about:blank'));

    const child = spawn(choice.executablePath, args, {
      detached: true,
      stdio: 'ignore',
      windowsHide: headless,
    });
    child.unref();

    // Wait up to 15s for DevToolsActivePort
    let dtInfo = null;
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      dtInfo = readDevToolsActivePort(profileDir);
      if (dtInfo && (await isTcpPortOpen(dtInfo.port, '127.0.0.1', 300))) {
        break;
      }
      dtInfo = null;
      await sleep(100);
    }

    if (!dtInfo) {
      throw new Error(
        `Launched ${choice.browser} (${choice.executablePath}) with profile "${profileDir}", ` +
          `but DevToolsActivePort did not appear within 15s. Check whether a policy blocks --remote-debugging-port or another instance holds "${profileDir}".`
      );
    }

    await this.cdp.connect(dtInfo.wsEndpoint, { connectTimeoutMs: 10000 });
    const ver = await this.cdp.send('Browser.getVersion', {}, undefined, 5000);
    this.connection = {
      mode: 'managed',
      browser: choice.browser,
      executablePath: choice.executablePath,
      userDataDir: profileDir,
      wsEndpoint: dtInfo.wsEndpoint,
      pid: child.pid || null,
      product: ver.product || 'Chromium',
    };

    await this._configureDownloadBehavior();

    // Ensure at least one page target exists
    let pages = await this.listPageTargets();
    const pageDeadline = Date.now() + 5000;
    while (pages.length === 0 && Date.now() < pageDeadline) {
      await sleep(100);
      pages = await this.listPageTargets();
    }
    if (pages.length === 0) {
      const created = await this.cdp.send('Target.createTarget', { url: normalizeUrl(opts.startUrl || 'about:blank') });
      this.activeTargetId = created.targetId;
    } else {
      this.activeTargetId = pages[0].targetId;
    }

    await this.ensurePageSession(this.activeTargetId);
    this._saveSessionFile();
    return this.status();
  }

  async ensureConnected(launchOpts = {}) {
    if (this.cdp.isConnected && this.connection) {
      const pages = await this.listPageTargets();
      if (pages.length === 0) {
        const created = await this.cdp.send('Target.createTarget', { url: 'about:blank' });
        this.activeTargetId = created.targetId;
      } else if (!this.activeTargetId || !pages.some((p) => p.targetId === this.activeTargetId)) {
        this.activeTargetId = pages[0].targetId;
      }
      return this.ensurePageSession(this.activeTargetId);
    }
    const reconnected = await this._tryReconnectSavedSession();
    if (reconnected) {
      const pages = await this.listPageTargets();
      if (pages.length === 0) {
        const created = await this.cdp.send('Target.createTarget', { url: 'about:blank' });
        this.activeTargetId = created.targetId;
      } else if (!this.activeTargetId || !pages.some((p) => p.targetId === this.activeTargetId)) {
        this.activeTargetId = pages[0].targetId;
      }
      return this.ensurePageSession(this.activeTargetId);
    }
    await this.launch({ mode: 'managed', ...launchOpts });
    return this.ensurePageSession(this.activeTargetId);
  }

  async listPageTargets() {
    if (!this.cdp.isConnected) return [];
    const { targetInfos = [] } = await this.cdp.send('Target.getTargets', {}, undefined, 5000);
    return targetInfos.filter((t) => t.type === 'page');
  }

  async ensurePageSession(targetId) {
    if (!targetId) {
      const pages = await this.listPageTargets();
      if (pages.length === 0) {
        const created = await this.cdp.send('Target.createTarget', { url: 'about:blank' });
        targetId = created.targetId;
      } else {
        targetId = pages[0].targetId;
      }
      this.activeTargetId = targetId;
    }

    const existing = this.sessions.get(targetId);
    if (existing) {
      return existing;
    }

    const { sessionId } = await this.cdp.send('Target.attachToTarget', {
      targetId,
      flatten: true,
    });
    const state = {
      sessionId,
      targetId,
      consoleLogs: [],
      networkRequests: new Map(),
      networkOrder: [],
      inFlightIds: new Set(),
      lastNetworkActivityAt: Date.now(),
      dialogs: [],
      pendingDialog: null,
    };
    this.sessions.set(targetId, state);
    this.sessionToTarget.set(sessionId, targetId);

    await Promise.allSettled([
      this.cdp.send('Page.enable', {}, sessionId, 5000),
      this.cdp.send('Runtime.enable', {}, sessionId, 5000),
      this.cdp.send('DOM.enable', {}, sessionId, 5000),
      this.cdp.send('Network.enable', {}, sessionId, 5000),
      this.cdp.send('Log.enable', {}, sessionId, 5000),
    ]);

    return state;
  }

  async _sendToActivePage(method, params = {}, timeoutMs = 20000) {
    let state = await this.ensureConnected();
    try {
      return await this.cdp.send(method, params, state.sessionId, timeoutMs);
    } catch (err) {
      if (err && (err.cdpCode === -32001 || /Session with given id not found/i.test(err.message))) {
        this.sessions.delete(state.targetId);
        this.sessionToTarget.delete(state.sessionId);
        state = await this.ensurePageSession(state.targetId);
        return await this.cdp.send(method, params, state.sessionId, timeoutMs);
      }
      throw err;
    }
  }

  async _evalRaw(expression, { returnByValue = true, awaitPromise = true, userGesture = true, timeoutMs = 20000 } = {}) {
    const res = await this._sendToActivePage(
      'Runtime.evaluate',
      { expression, returnByValue, awaitPromise, userGesture },
      timeoutMs
    );
    if (res.exceptionDetails) {
      const msg = res.exceptionDetails.exception?.description || res.exceptionDetails.text || 'Evaluation failed';
      throw new Error(`Page JS error: ${msg}`);
    }
    return res.result;
  }

  async status() {
    if (!this.cdp.isConnected) {
      await this._tryReconnectSavedSession();
    }
    const detected = await detectBrowsers();
    let tabs = [];
    if (this.cdp.isConnected) {
      const pages = await this.listPageTargets();
      tabs = pages.map((p, index) => ({
        index,
        targetId: p.targetId,
        title: p.title,
        url: p.url,
        active: p.targetId === this.activeTargetId,
      }));
    }
    return {
      connected: this.cdp.isConnected,
      connection: this.connection,
      activeTargetId: this.activeTargetId,
      dialogPolicy: this.dialogPolicy,
      dataDir: this.dataDir,
      downloadsDir: this.downloadsDir,
      screenshotsDir: this.screenshotsDir,
      tabs,
      detectedBrowsers: detected,
    };
  }

  async close({ closeBrowser = false, forceCloseAttached = false } = {}) {
    if (!this.cdp.isConnected) {
      await this._tryReconnectSavedSession();
    }
    if (!this.cdp.isConnected) {
      this._clearSessionFile();
      return { closed: true, note: 'No active browser session was connected.' };
    }

    if (closeBrowser) {
      if (this.connection?.mode === 'attach' && !forceCloseAttached) {
        this.cdp.close();
        this._clearSessionFile();
        return {
          detached: true,
          closedBrowser: false,
          note: 'Detached safely from attached personal browser without killing it. Pass forceCloseAttached: true to force close.',
        };
      }
      try {
        await this.cdp.send('Browser.close', {}, undefined, 5000);
      } catch {
        // ignore if socket closes mid-call
      }
      const pid = this.connection?.pid;
      this.cdp.close();
      this._clearSessionFile();
      if (pid) {
        await sleep(300);
      }
      return { closedBrowser: true, pid: pid || null };
    }

    // Close active tab only
    const pages = await this.listPageTargets();
    if (pages.length <= 1) {
      return {
        closedTab: false,
        note: 'Only 1 tab remains; pass closeBrowser: true to shut down the browser.',
      };
    }
    const targetToClose = this.activeTargetId || pages[0].targetId;
    await this.cdp.send('Target.closeTarget', { targetId: targetToClose });
    this.sessions.delete(targetToClose);
    const remaining = await this.listPageTargets();
    this.activeTargetId = remaining[0]?.targetId || null;
    if (this.activeTargetId) {
      await this.ensurePageSession(this.activeTargetId);
      await this.cdp.send('Target.activateTarget', { targetId: this.activeTargetId }).catch(() => {});
    }
    this._saveSessionFile();
    return { closedTab: true, closedTargetId: targetToClose, activeTargetId: this.activeTargetId };
  }

  async tabs({ action = 'list', url = null, targetId = null, index = null, match = null } = {}) {
    await this.ensureConnected();
    const pages = await this.listPageTargets();

    const findTarget = () => {
      if (targetId) return pages.find((p) => p.targetId === targetId) || null;
      if (Number.isInteger(index) && index >= 0 && index < pages.length) return pages[index];
      if (match) {
        const needle = String(match).toLowerCase();
        return (
          pages.find(
            (p) => (p.url || '').toLowerCase().includes(needle) || (p.title || '').toLowerCase().includes(needle)
          ) || null
        );
      }
      return null;
    };

    if (action === 'list') {
      return {
        activeTargetId: this.activeTargetId,
        tabs: pages.map((p, i) => ({
          index: i,
          targetId: p.targetId,
          title: p.title,
          url: p.url,
          active: p.targetId === this.activeTargetId,
        })),
      };
    }

    if (action === 'new') {
      const created = await this.cdp.send('Target.createTarget', {
        url: normalizeUrl(url || 'about:blank'),
      });
      this.activeTargetId = created.targetId;
      await this.ensurePageSession(this.activeTargetId);
      await this.cdp.send('Target.activateTarget', { targetId: this.activeTargetId }).catch(() => {});
      await this._sendToActivePage('Page.bringToFront', {}).catch(() => {});
      if (url && url !== 'about:blank') {
        await this._waitForLoadState('load', 15000).catch(() => {});
      }
      this._saveSessionFile();
      return this.tabs({ action: 'list' });
    }

    if (action === 'switch') {
      const found = findTarget();
      if (!found) {
        throw new Error(`No tab matched switch criteria (targetId=${targetId}, index=${index}, match=${match})`);
      }
      this.activeTargetId = found.targetId;
      await this.ensurePageSession(this.activeTargetId);
      await this.cdp.send('Target.activateTarget', { targetId: this.activeTargetId }).catch(() => {});
      await this._sendToActivePage('Page.bringToFront', {}).catch(() => {});
      this._saveSessionFile();
      return { switchedTo: found, ...(await this.tabs({ action: 'list' })) };
    }

    if (action === 'close') {
      if (pages.length <= 1) {
        return {
          closedTab: false,
          note: 'Only 1 tab remains; pass browser_close({ closeBrowser: true }) to shut down the browser.',
          ...(await this.tabs({ action: 'list' })),
        };
      }
      const found = findTarget() || pages.find((p) => p.targetId === this.activeTargetId);
      if (!found) throw new Error('No matching tab found to close');
      await this.cdp.send('Target.closeTarget', { targetId: found.targetId });
      this.sessions.delete(found.targetId);
      const remaining = await this.listPageTargets();
      if (this.activeTargetId === found.targetId) {
        this.activeTargetId = remaining[0]?.targetId || null;
        if (this.activeTargetId) {
          await this.ensurePageSession(this.activeTargetId);
          await this.cdp.send('Target.activateTarget', { targetId: this.activeTargetId }).catch(() => {});
        }
      }
      this._saveSessionFile();
      return { closedTargetId: found.targetId, ...(await this.tabs({ action: 'list' })) };
    }

    throw new Error(`Unsupported tabs action: ${action}`);
  }

  async _waitForLoadState(waitUntil = 'load', timeoutMs = 20000) {
    if (waitUntil === 'none') return;
    const state = await this.ensureConnected();
    const deadline = Date.now() + timeoutMs;

    if (waitUntil === 'domcontentloaded' || waitUntil === 'load') {
      const wantComplete = waitUntil === 'load';
      while (Date.now() < deadline) {
        try {
          const rs = await this._evalRaw('document.readyState', { timeoutMs: 3000 });
          const val = rs?.value;
          if (wantComplete ? val === 'complete' : val === 'interactive' || val === 'complete') {
            return;
          }
        } catch {
          // execution context may be navigating
        }
        await sleep(100);
      }
      return;
    }

    if (waitUntil === 'networkidle') {
      while (Date.now() < deadline) {
        let ready = false;
        try {
          const rs = await this._evalRaw('document.readyState', { timeoutMs: 3000 });
          ready = rs?.value === 'complete';
        } catch {
          ready = false;
        }
        if (ready && state.inFlightIds.size === 0 && Date.now() - state.lastNetworkActivityAt >= 500) {
          return;
        }
        await sleep(120);
      }
    }
  }

  async navigate({
    action = 'goto',
    url = null,
    waitUntil = 'load',
    timeoutMs = 30000,
    ignoreCache = false,
    includeSnapshot = false,
  } = {}) {
    const state = await this.ensureConnected();
    await this._sendToActivePage('Page.bringToFront', {}).catch(() => {});

    if (action === 'goto' || (url && action === 'goto')) {
      if (!url) throw new Error('url is required for navigate action="goto"');
      const targetUrl = normalizeUrl(url);
      let loadPromise = null;
      if (waitUntil === 'load') {
        loadPromise = this.cdp
          .waitForEvent('Page.loadEventFired', (_p, sid) => sid === state.sessionId, timeoutMs)
          .catch(() => null);
      } else if (waitUntil === 'domcontentloaded') {
        loadPromise = this.cdp
          .waitForEvent('Page.domContentEventFired', (_p, sid) => sid === state.sessionId, timeoutMs)
          .catch(() => null);
      }

      const navRes = await this._sendToActivePage('Page.navigate', { url: targetUrl }, timeoutMs);
      if (navRes.errorText) {
        throw new Error(`Navigation to "${targetUrl}" failed: ${navRes.errorText}`);
      }
      if (loadPromise) {
        await loadPromise;
      }
      await this._waitForLoadState(waitUntil, Math.min(timeoutMs, 15000));
    } else if (action === 'reload') {
      const loadPromise =
        waitUntil !== 'none'
          ? this.cdp
              .waitForEvent('Page.loadEventFired', (_p, sid) => sid === state.sessionId, timeoutMs)
              .catch(() => null)
          : null;
      await this._sendToActivePage('Page.reload', { ignoreCache: Boolean(ignoreCache) }, timeoutMs);
      if (loadPromise) await loadPromise;
      await this._waitForLoadState(waitUntil, Math.min(timeoutMs, 15000));
    } else if (action === 'back' || action === 'forward') {
      const hist = await this._sendToActivePage('Page.getNavigationHistory', {});
      const targetIdx = action === 'back' ? hist.currentIndex - 1 : hist.currentIndex + 1;
      if (targetIdx < 0 || targetIdx >= (hist.entries || []).length) {
        throw new Error(`Cannot navigate ${action}: at history boundary (index ${hist.currentIndex})`);
      }
      await this._sendToActivePage('Page.navigateToHistoryEntry', {
        entryId: hist.entries[targetIdx].id,
      });
      await this._waitForLoadState(waitUntil, Math.min(timeoutMs, 15000));
    } else {
      throw new Error(`Unknown navigate action: ${action}`);
    }

    const info = await this._evalRaw('({ title: document.title, url: location.href })');
    const result = {
      title: info?.value?.title || '',
      url: info?.value?.url || '',
      targetId: this.activeTargetId,
    };

    if (includeSnapshot) {
      const snap = await this.snapshot({ mode: 'interactive' });
      result.snapshot = snap.text;
      result.interactiveCount = snap.interactiveCount;
    }
    return result;
  }

  async snapshot({
    mode = 'interactive',
    rootSelector = null,
    maxChars = 24000,
    annotateScreenshot = false,
  } = {}) {
    await this.ensureConnected();
    const expr = buildSnapshotExpression({
      mode,
      rootSelector,
      maxChars,
      annotate: Boolean(annotateScreenshot),
    });

    let snapData;
    let image = null;
    try {
      const res = await this._evalRaw(expr);
      snapData = res?.value || {};
      if (snapData.error) {
        throw new Error(snapData.error);
      }
      if (annotateScreenshot) {
        await sleep(60);
        const shot = await this.screenshot({
          format: 'png',
          returnBase64: true,
          filePrefix: 'annotated',
        });
        image = shot.image || null;
        snapData.annotatedScreenshotPath = shot.filePath;
      }
    } finally {
      if (annotateScreenshot) {
        await this._evalRaw(REMOVE_OVERLAY_EXPRESSION).catch(() => {});
      }
    }

    return { ...snapData, ...(image ? { image } : {}) };
  }

  async _resolveClickCoordinates(opts) {
    if (typeof opts.x === 'number' && typeof opts.y === 'number') {
      return { x: opts.x, y: opts.y, tag: 'point', text: '' };
    }
    const expr = buildResolveTargetExpression({
      ref: opts.ref,
      selector: opts.selector,
      role: opts.role,
      text: opts.text,
      exact: opts.exact,
      nth: opts.nth,
      xpath: opts.xpath,
      scrollIntoView: true,
      jsClick: Boolean(opts.jsClick),
    });
    const res = await this._evalRaw(expr);
    const val = res?.value;
    if (!val || !val.found) {
      throw new Error(val?.reason || 'Target element not found');
    }
    return val;
  }

  async _raceWithManualDialog(promise, state) {
    if (this.dialogPolicy !== 'manual') {
      return await promise;
    }
    let offDialog = null;
    const dialogRace = new Promise((resolve) => {
      offDialog = this.cdp.on('Page.javascriptDialogOpening', (params, sid) => {
        if (sid === state.sessionId) {
          resolve({ __dialogOpened: true, type: params.type, message: params.message });
        }
      });
    });
    try {
      return await Promise.race([promise, dialogRace]);
    } finally {
      if (offDialog) offDialog();
    }
  }

  async click(opts = {}) {
    const state = await this.ensureConnected();
    const target = await this._resolveClickCoordinates(opts);

    if (!opts.jsClick) {
      const button = opts.button || 'left';
      const clickCount = Number(opts.clickCount) || 1;
      const modifiers = parseModifiersList(opts.modifiers);
      const buttonsMask = button === 'right' ? 2 : button === 'middle' ? 4 : 1;

      const doClick = async () => {
        await this._sendToActivePage('Input.dispatchMouseEvent', {
          type: 'mouseMoved',
          x: target.x,
          y: target.y,
          modifiers,
        });
        for (let i = 1; i <= clickCount; i++) {
          await this._sendToActivePage('Input.dispatchMouseEvent', {
            type: 'mousePressed',
            x: target.x,
            y: target.y,
            button,
            buttons: buttonsMask,
            clickCount: i,
            modifiers,
          });
          await this._sendToActivePage('Input.dispatchMouseEvent', {
            type: 'mouseReleased',
            x: target.x,
            y: target.y,
            button,
            buttons: 0,
            clickCount: i,
            modifiers,
          });
        }
        return { clicked: true };
      };

      const raceRes = await this._raceWithManualDialog(doClick(), state);
      if (raceRes && raceRes.__dialogOpened) {
        return {
          clicked: true,
          x: target.x,
          y: target.y,
          tag: target.tag,
          dialogOpened: { type: raceRes.type, message: raceRes.message },
        };
      }
    }

    await sleep(80);
    const out = {
      clicked: true,
      x: target.x,
      y: target.y,
      tag: target.tag,
      text: target.text,
    };
    if (opts.includeSnapshot) {
      const snap = await this.snapshot({ mode: 'interactive' });
      out.snapshot = snap.text;
    }
    return out;
  }

  async hover(opts = {}) {
    await this.ensureConnected();
    const target = await this._resolveClickCoordinates({ ...opts, jsClick: false });
    await this._sendToActivePage('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x: target.x,
      y: target.y,
    });
    await sleep(60);
    return { hovered: true, x: target.x, y: target.y, tag: target.tag, text: target.text };
  }

  async fill(opts = {}) {
    await this.ensureConnected();
    const textValue = String(opts.value ?? opts.text ?? '');
    const clear = opts.clear !== false;
    const typeDelayMs = Number(opts.typeDelayMs) || 0;
    const locator = {
      ref: opts.ref,
      selector: opts.selector,
      role: opts.role,
      text: opts.labelText,
      exact: opts.exact,
      nth: opts.nth,
      xpath: opts.xpath,
    };

    const prepRes = await this._evalRaw(buildPrepareInputExpression(locator, { clear }));
    const prep = prepRes?.value;
    if (!prep || !prep.found) {
      throw new Error(prep?.reason || 'Input element not found');
    }

    // Click to ensure real browser focus on the input
    await this._sendToActivePage('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x: prep.x,
      y: prep.y,
    });
    await this._sendToActivePage('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x: prep.x,
      y: prep.y,
      button: 'left',
      buttons: 1,
      clickCount: 1,
    });
    await this._sendToActivePage('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x: prep.x,
      y: prep.y,
      button: 'left',
      buttons: 0,
      clickCount: 1,
    });

    if (clear) {
      await this._evalRaw(buildPrepareInputExpression(locator, { clear: true }));
    }

    if (textValue.length > 0) {
      if (typeDelayMs > 0) {
        for (const ch of textValue) {
          await this._sendToActivePage('Input.dispatchKeyEvent', {
            type: 'keyDown',
            text: ch,
            unmodifiedText: ch,
            key: ch,
          });
          await this._sendToActivePage('Input.dispatchKeyEvent', {
            type: 'keyUp',
            key: ch,
          });
          await sleep(typeDelayMs);
        }
      } else {
        await this._sendToActivePage('Input.insertText', { text: textValue });
      }
    }

    const verified = await this._evalRaw(buildVerifyOrSetInputExpression(locator, textValue));

    if (opts.pressEnter) {
      await this.pressKey({ key: 'Enter' });
    }

    const out = {
      filled: true,
      tag: prep.tag,
      value: verified?.value?.value ?? textValue,
      pressedEnter: Boolean(opts.pressEnter),
    };
    if (opts.includeSnapshot) {
      const snap = await this.snapshot({ mode: 'interactive' });
      out.snapshot = snap.text;
    }
    return out;
  }

  async pressKey({ key, repeat = 1, delayMs = 30 } = {}) {
    await this.ensureConnected();
    const combo = parseKeyCombo(key);
    const times = Math.max(1, Number(repeat) || 1);

    for (let t = 0; t < times; t++) {
      for (const mk of combo.modifierKeys) {
        await this._sendToActivePage('Input.dispatchKeyEvent', {
          type: 'rawKeyDown',
          key: mk.key,
          code: mk.code,
          windowsVirtualKeyCode: mk.windowsVirtualKeyCode,
          nativeVirtualKeyCode: mk.nativeVirtualKeyCode,
          modifiers: combo.modifiers,
        });
      }

      const keyDownParams = {
        type: combo.text ? 'keyDown' : 'rawKeyDown',
        key: combo.key,
        code: combo.code,
        windowsVirtualKeyCode: combo.windowsVirtualKeyCode,
        nativeVirtualKeyCode: combo.nativeVirtualKeyCode,
        modifiers: combo.modifiers,
      };
      if (combo.text) {
        keyDownParams.text = combo.text;
        keyDownParams.unmodifiedText = combo.text;
      }
      await this._sendToActivePage('Input.dispatchKeyEvent', keyDownParams);
      await this._sendToActivePage('Input.dispatchKeyEvent', {
        type: 'keyUp',
        key: combo.key,
        code: combo.code,
        windowsVirtualKeyCode: combo.windowsVirtualKeyCode,
        nativeVirtualKeyCode: combo.nativeVirtualKeyCode,
        modifiers: combo.modifiers,
      });

      for (let i = combo.modifierKeys.length - 1; i >= 0; i--) {
        const mk = combo.modifierKeys[i];
        await this._sendToActivePage('Input.dispatchKeyEvent', {
          type: 'keyUp',
          key: mk.key,
          code: mk.code,
          windowsVirtualKeyCode: mk.windowsVirtualKeyCode,
          nativeVirtualKeyCode: mk.nativeVirtualKeyCode,
          modifiers: 0,
        });
      }

      if (t + 1 < times && delayMs > 0) await sleep(delayMs);
    }

    return { pressed: key, repeat: times };
  }

  async select(opts = {}) {
    await this.ensureConnected();
    const res = await this._evalRaw(
      buildSelectExpression(
        { ref: opts.ref, selector: opts.selector, role: opts.role, text: opts.text, exact: opts.exact, nth: opts.nth, xpath: opts.xpath },
        { values: opts.values, labels: opts.labels, indices: opts.indices }
      )
    );
    const val = res?.value;
    if (!val || !val.found || !val.matched) {
      throw new Error(val?.reason || 'Failed to select option');
    }
    return val;
  }

  async scroll(opts = {}) {
    await this.ensureConnected();
    const direction = opts.direction || 'down';
    const amount = Number(opts.amount) || 600;
    const hasLocator = Boolean(opts.ref || opts.selector || opts.role || opts.text || opts.xpath);

    if (opts.useWheel && !hasLocator && ['up', 'down', 'left', 'right'].includes(direction)) {
      const dx = direction === 'left' ? -amount : direction === 'right' ? amount : 0;
      const dy = direction === 'up' ? -amount : direction === 'down' ? amount : 0;
      await this._sendToActivePage('Input.dispatchMouseEvent', {
        type: 'mouseWheel',
        x: 300,
        y: 300,
        deltaX: dx,
        deltaY: dy,
      });
      await sleep(80);
      const pos = await this._evalRaw('({ scrollLeft: Math.round(window.scrollX), scrollTop: Math.round(window.scrollY) })');
      return { ok: true, ...(pos?.value || {}) };
    }

    const res = await this._evalRaw(
      buildScrollExpression(
        hasLocator ? { ref: opts.ref, selector: opts.selector, role: opts.role, text: opts.text, nth: opts.nth, xpath: opts.xpath } : null,
        { direction, amount }
      )
    );
    const val = res?.value;
    if (!val || !val.ok) {
      throw new Error(val?.reason || 'Scroll failed');
    }
    return val;
  }

  async drag(opts = {}) {
    await this.ensureConnected();
    const fromLocator = { ref: opts.fromRef, selector: opts.fromSelector, text: opts.fromText, xpath: opts.fromXpath };
    const toLocator = { ref: opts.toRef, selector: opts.toSelector, text: opts.toText, xpath: opts.toXpath };

    const src =
      typeof opts.fromX === 'number' && typeof opts.fromY === 'number'
        ? { x: opts.fromX, y: opts.fromY }
        : await this._resolveClickCoordinates({ ...fromLocator, jsClick: false });
    const dst =
      typeof opts.toX === 'number' && typeof opts.toY === 'number'
        ? { x: opts.toX, y: opts.toY }
        : await this._resolveClickCoordinates({ ...toLocator, jsClick: false });

    const steps = Math.max(2, Number(opts.steps) || 12);
    await this._sendToActivePage('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x: src.x,
      y: src.y,
    });
    await this._sendToActivePage('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x: src.x,
      y: src.y,
      button: 'left',
      buttons: 1,
      clickCount: 1,
    });
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      await this._sendToActivePage('Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x: Math.round(src.x + (dst.x - src.x) * t),
        y: Math.round(src.y + (dst.y - src.y) * t),
        button: 'left',
        buttons: 1,
      });
      await sleep(15);
    }
    await this._sendToActivePage('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x: dst.x,
      y: dst.y,
      button: 'left',
      buttons: 0,
      clickCount: 1,
    });

    if (opts.html5Drag !== false && (opts.fromRef || opts.fromSelector || opts.fromText) && (opts.toRef || opts.toSelector || opts.toText)) {
      await this._evalRaw(buildHtml5DragExpression(fromLocator, toLocator)).catch(() => {});
    }

    return { dragged: true, from: { x: src.x, y: src.y }, to: { x: dst.x, y: dst.y }, steps };
  }

  async wait(opts = {}) {
    const state = await this.ensureConnected();
    const timeoutMs = Number(opts.timeoutMs) || 15000;

    if (typeof opts.sleepMs === 'number' && opts.sleepMs > 0) {
      await sleep(opts.sleepMs);
      return { waited: true, sleepMs: opts.sleepMs };
    }

    if (opts.networkIdle) {
      await this._waitForLoadState('networkidle', timeoutMs);
      return { waited: true, condition: 'networkIdle' };
    }

    const deadline = Date.now() + timeoutMs;
    const wantState = opts.state || 'visible';

    while (Date.now() < deadline) {
      if (opts.urlContains) {
        const res = await this._evalRaw('location.href').catch(() => null);
        if (res?.value && String(res.value).includes(opts.urlContains)) {
          return { waited: true, condition: 'urlContains', url: res.value };
        }
      } else if (Array.isArray(opts.anyText) && opts.anyText.length > 0) {
        const needles = JSON.stringify(opts.anyText.map((s) => String(s)));
        const res = await this._evalRaw(`(() => {
          const body = document.body?.innerText || '';
          const list = ${needles};
          for (let i = 0; i < list.length; i++) {
            if (list[i] && body.includes(list[i])) return { idx: i, text: list[i] };
          }
          return null;
        })()`).catch(() => null);
        if (res?.value) {
          return {
            waited: true,
            condition: 'anyText',
            matchedText: res.value.text,
            matchedIndex: res.value.idx,
          };
        }
      } else if (opts.text) {
        const needle = JSON.stringify(String(opts.text));
        const res = await this._evalRaw(`(document.body?.innerText || '').includes(${needle})`).catch(() => null);
        const present = Boolean(res?.value);
        if ((wantState === 'hidden' || wantState === 'detached') ? !present : present) {
          return { waited: true, condition: 'text', text: opts.text, state: wantState };
        }
      } else if (opts.selector) {
        const res = await this._evalRaw(buildWaitSelectorExpression(opts.selector)).catch(() => null);
        const st = res?.value || { attached: false, visible: false };
        const matched =
          (wantState === 'visible' && st.visible) ||
          (wantState === 'attached' && st.attached) ||
          (wantState === 'hidden' && !st.visible) ||
          (wantState === 'detached' && !st.attached);
        if (matched) {
          return { waited: true, condition: 'selector', selector: opts.selector, state: wantState };
        }
      } else if (opts.predicateJs) {
        const res = await this._evalRaw(`Boolean((${opts.predicateJs})())`).catch(() => null);
        if (res?.value === true) {
          return { waited: true, condition: 'predicateJs' };
        }
      } else {
        if (state.inFlightIds.size === 0) return { waited: true };
      }
      await sleep(150);
    }

    throw new Error(`Timed out after ${timeoutMs}ms waiting for condition: ${JSON.stringify(opts)}`);
  }

  async screenshot(opts = {}) {
    await this.ensureConnected();

    if (opts.asPdf) {
      const pdfRes = await this._sendToActivePage(
        'Page.printToPDF',
        {
          landscape: Boolean(opts.landscape),
          printBackground: opts.printBackground !== false,
          preferCSSPageSize: true,
        },
        30000
      );
      const savePath = opts.savePath
        ? path.resolve(opts.savePath)
        : path.join(this.screenshotsDir, `page-${formatTimestamp()}.pdf`);
      fs.mkdirSync(path.dirname(savePath), { recursive: true });
      const buf = Buffer.from(pdfRes.data, 'base64');
      fs.writeFileSync(savePath, buf);
      return {
        asPdf: true,
        filePath: savePath,
        bytes: buf.length,
      };
    }

    const format = opts.format === 'jpeg' || opts.format === 'webp' ? opts.format : 'png';
    const captureParams = {
      format,
      ...(format !== 'png' ? { quality: Number(opts.quality) || 82 } : {}),
    };

    if (opts.ref || opts.selector || opts.role || opts.text || opts.xpath) {
      const target = await this._resolveClickCoordinates({
        ref: opts.ref,
        selector: opts.selector,
        role: opts.role,
        text: opts.text,
        xpath: opts.xpath,
        jsClick: false,
      });
      const r = target.rect;
      captureParams.clip = {
        x: Math.max(0, typeof r.pageX === 'number' ? r.pageX : r.x),
        y: Math.max(0, typeof r.pageY === 'number' ? r.pageY : r.y),
        width: Math.max(1, r.width),
        height: Math.max(1, r.height),
        scale: 1,
      };
      captureParams.captureBeyondViewport = true;
    } else if (opts.fullPage) {
      const metrics = await this._sendToActivePage('Page.getLayoutMetrics', {});
      const cs = metrics.cssContentSize || metrics.contentSize;
      if (cs) {
        captureParams.clip = {
          x: 0,
          y: 0,
          width: Math.min(Math.ceil(cs.width), 16000),
          height: Math.min(Math.ceil(cs.height), 16000),
          scale: 1,
        };
        captureParams.captureBeyondViewport = true;
      }
    }

    const shot = await this._sendToActivePage('Page.captureScreenshot', captureParams, 25000);
    const ext = format === 'jpeg' ? 'jpg' : format;
    const prefix = opts.filePrefix || 'shot';
    const savePath = opts.savePath
      ? path.resolve(opts.savePath)
      : path.join(this.screenshotsDir, `${prefix}-${formatTimestamp()}.${ext}`);
    fs.mkdirSync(path.dirname(savePath), { recursive: true });
    const rawBuf = Buffer.from(shot.data, 'base64');
    fs.writeFileSync(savePath, rawBuf);

    let inlineData = shot.data;
    let inlineMime = format === 'jpeg' ? 'image/jpeg' : format === 'webp' ? 'image/webp' : 'image/png';
    let compressedForInline = false;

    if (opts.returnBase64 !== false && inlineData.length > INLINE_IMAGE_MAX_BASE64) {
      const jpegParams = { ...captureParams, format: 'jpeg', quality: 75 };
      const jpegShot = await this._sendToActivePage('Page.captureScreenshot', jpegParams, 25000);
      if (jpegShot.data.length <= INLINE_IMAGE_MAX_BASE64) {
        inlineData = jpegShot.data;
        inlineMime = 'image/jpeg';
        compressedForInline = true;
      } else {
        const lowQ = await this._sendToActivePage('Page.captureScreenshot', { ...captureParams, format: 'jpeg', quality: 45 }, 25000);
        inlineData = lowQ.data;
        inlineMime = 'image/jpeg';
        compressedForInline = true;
      }
    }

    return {
      filePath: savePath,
      bytes: rawBuf.length,
      format,
      compressedForInline,
      ...(opts.returnBase64 !== false
        ? {
            image: {
              data: inlineData,
              mimeType: inlineMime,
            },
          }
        : {}),
    };
  }

  async uploadDownload(opts = {}) {
    const state = await this.ensureConnected();
    const action = opts.action || 'upload';

    if (action === 'upload') {
      const files = (opts.filePaths || []).map((p) => path.resolve(p));
      if (!files.length) throw new Error('filePaths must be a non-empty array of local file paths');
      for (const f of files) {
        if (!fs.existsSync(f)) throw new Error(`Upload file does not exist: ${f}`);
      }

      if (opts.triggerRef || opts.triggerSelector || opts.triggerText) {
        await this._sendToActivePage('Page.setInterceptFileChooserDialog', { enabled: true });
        try {
          const chooserPromise = this.cdp.waitForEvent(
            'Page.fileChooserOpened',
            (_p, sid) => sid === state.sessionId,
            Number(opts.timeoutMs) || 10000
          );
          await this.click({
            ref: opts.triggerRef,
            selector: opts.triggerSelector,
            text: opts.triggerText,
          });
          const { params } = await chooserPromise;
          if (!params.backendNodeId) {
            throw new Error('File chooser opened without backendNodeId');
          }
          await this._sendToActivePage('DOM.setFileInputFiles', {
            files,
            backendNodeId: params.backendNodeId,
          });
          return { uploaded: true, mode: 'fileChooser', files };
        } finally {
          await this._sendToActivePage('Page.setInterceptFileChooserDialog', { enabled: false }).catch(() => {});
        }
      }

      // Direct <input type="file"> upload
      const locator = {
        ref: opts.ref,
        selector: opts.selector || 'input[type="file"]',
        text: opts.text,
        xpath: opts.xpath,
      };
      const evalObj = await this._evalRaw(buildLocateElementObjectExpression(locator), {
        returnByValue: false,
      });
      if (!evalObj || !evalObj.objectId) {
        throw new Error(`No file input element found for locator: ${JSON.stringify(locator)}`);
      }
      const desc = await this._sendToActivePage('DOM.describeNode', { objectId: evalObj.objectId });
      const backendNodeId = desc.node?.backendNodeId;
      if (!backendNodeId) {
        throw new Error('Could not resolve backendNodeId for file input');
      }
      await this._sendToActivePage('DOM.setFileInputFiles', {
        files,
        backendNodeId,
      });
      await this._sendToActivePage('Runtime.callFunctionOn', {
        objectId: evalObj.objectId,
        functionDeclaration: `function() {
          this.dispatchEvent(new Event('input', { bubbles: true }));
          this.dispatchEvent(new Event('change', { bubbles: true }));
        }`,
      }).catch(() => {});
      return { uploaded: true, mode: 'directInput', files };
    }

    if (action === 'set_download_dir') {
      if (!opts.downloadDir) throw new Error('downloadDir is required');
      this.downloadsDir = path.resolve(opts.downloadDir);
      fs.mkdirSync(this.downloadsDir, { recursive: true });
      await this._configureDownloadBehavior();
      return { downloadDir: this.downloadsDir };
    }

    if (action === 'list_downloads') {
      const items = this.downloadOrder.map((g) => this.downloads.get(g)).filter(Boolean);
      return { downloadsDir: this.downloadsDir, downloads: items };
    }

    if (action === 'wait_download') {
      const timeoutMs = Number(opts.timeoutMs) || 20000;
      const beforeCount = this.downloadOrder.length;
      const deadline = Date.now() + timeoutMs;

      if (opts.triggerRef || opts.triggerSelector || opts.triggerText) {
        await this.click({
          ref: opts.triggerRef,
          selector: opts.triggerSelector,
          text: opts.triggerText,
        });
      }

      while (Date.now() < deadline) {
        const guids = opts.triggerRef || opts.triggerSelector || opts.triggerText
          ? this.downloadOrder.slice(beforeCount)
          : this.downloadOrder.slice(-1);
        const latest = guids.length ? this.downloads.get(guids[guids.length - 1]) : null;
        if (latest && latest.state === 'completed') {
          return { completed: true, download: latest };
        }
        if (latest && latest.state === 'canceled') {
          throw new Error(`Download was canceled: ${latest.suggestedFilename}`);
        }
        await sleep(150);
      }
      throw new Error(`Timed out after ${timeoutMs}ms waiting for download completion`);
    }

    throw new Error(`Unsupported uploadDownload action: ${action}`);
  }

  async evaluate({ expression, awaitPromise = true } = {}) {
    await this.ensureConnected();
    if (!expression || typeof expression !== 'string') {
      throw new Error('expression must be a non-empty JS string');
    }
    const res = await this._evalRaw(expression, { returnByValue: true, awaitPromise });
    return {
      type: res?.type || 'undefined',
      value: 'value' in (res || {}) ? res.value : res?.description ?? null,
    };
  }

  async runSteps({ steps = [], stopOnError = true } = {}) {
    await this.ensureConnected();
    if (!Array.isArray(steps) || steps.length === 0) {
      throw new Error('steps must be a non-empty array');
    }

    const results = [];
    let lastImage = null;

    for (let i = 0; i < steps.length; i++) {
      const step = steps[i] || {};
      const act = step.action;
      try {
        let out;
        switch (act) {
          case 'navigate':
            out = await this.navigate({ ...step, action: step.navAction || 'goto' });
            break;
          case 'click':
            out = await this.click(step);
            break;
          case 'fill':
            out = await this.fill(step);
            break;
          case 'press_key':
            out = await this.pressKey(step);
            break;
          case 'select':
            out = await this.select(step);
            break;
          case 'hover':
            out = await this.hover(step);
            break;
          case 'scroll':
            out = await this.scroll(step);
            break;
          case 'drag':
            out = await this.drag(step);
            break;
          case 'wait':
            out = await this.wait(step);
            break;
          case 'evaluate':
            out = await this.evaluate(step);
            break;
          case 'snapshot':
            out = await this.snapshot(step);
            if (out.image) {
              lastImage = out.image;
              delete out.image;
            }
            break;
          case 'screenshot':
            out = await this.screenshot(step);
            if (out.image) {
              lastImage = out.image;
              delete out.image;
            }
            break;
          default:
            throw new Error(`Unknown step action: ${act}`);
        }
        results.push({ stepIndex: i, action: act, ok: true, result: out });
      } catch (err) {
        results.push({ stepIndex: i, action: act, ok: false, error: err.message });
        if (stopOnError) {
          return {
            completed: false,
            executedSteps: i + 1,
            totalSteps: steps.length,
            results,
            ...(lastImage ? { image: lastImage } : {}),
          };
        }
      }
    }

    return {
      completed: true,
      executedSteps: results.length,
      totalSteps: steps.length,
      results,
      ...(lastImage ? { image: lastImage } : {}),
    };
  }

  async diagnostics(opts = {}) {
    const state = await this.ensureConnected();
    const action = opts.action || 'console';
    const limit = Math.max(1, Math.min(Number(opts.limit) || 100, RING_CAP));

    if (action === 'console') {
      let logs = state.consoleLogs;
      if (opts.level) {
        const lv = String(opts.level).toLowerCase();
        logs = logs.filter((l) => String(l.level).toLowerCase() === lv);
      }
      return { count: logs.length, logs: logs.slice(-limit) };
    }

    if (action === 'network') {
      let items = state.networkOrder.map((id) => state.networkRequests.get(id)).filter(Boolean);
      if (opts.urlContains) {
        const needle = String(opts.urlContains).toLowerCase();
        items = items.filter((r) => r.url.toLowerCase().includes(needle));
      }
      if (opts.resourceType) {
        const rt = String(opts.resourceType).toLowerCase();
        items = items.filter((r) => String(r.resourceType).toLowerCase() === rt);
      }
      if (opts.onlyErrors) {
        items = items.filter((r) => r.failed || (typeof r.status === 'number' && r.status >= 400));
      }
      return { count: items.length, inFlight: state.inFlightIds.size, requests: items.slice(-limit) };
    }

    if (action === 'response_body') {
      if (!opts.requestId) throw new Error('requestId is required for action="response_body"');
      const body = await this._sendToActivePage('Network.getResponseBody', {
        requestId: opts.requestId,
      });
      const maxLen = Number(opts.maxChars) || 30000;
      const text = body.base64Encoded ? `[base64 ${body.body.length} chars]` : String(body.body || '').slice(0, maxLen);
      return { requestId: opts.requestId, base64Encoded: Boolean(body.base64Encoded), body: text };
    }

    if (action === 'clear') {
      state.consoleLogs = [];
      state.networkRequests.clear();
      state.networkOrder = [];
      return { cleared: true };
    }

    if (action === 'emulate') {
      const applied = {};
      if (typeof opts.width === 'number' && typeof opts.height === 'number') {
        await this._sendToActivePage('Emulation.setDeviceMetricsOverride', {
          width: opts.width,
          height: opts.height,
          deviceScaleFactor: Number(opts.deviceScaleFactor) || 1,
          mobile: Boolean(opts.mobile),
        });
        applied.viewport = { width: opts.width, height: opts.height, mobile: Boolean(opts.mobile) };
        if (opts.mobile) {
          await this._sendToActivePage('Emulation.setTouchEmulationEnabled', { enabled: true }).catch(() => {});
        }
      }
      if (opts.userAgent) {
        await this._sendToActivePage('Emulation.setUserAgentOverride', { userAgent: opts.userAgent });
        applied.userAgent = opts.userAgent;
      }
      if (opts.colorScheme === 'dark' || opts.colorScheme === 'light') {
        await this._sendToActivePage('Emulation.setEmulatedMedia', {
          features: [{ name: 'prefers-color-scheme', value: opts.colorScheme }],
        });
        applied.colorScheme = opts.colorScheme;
      }
      if (typeof opts.latitude === 'number' && typeof opts.longitude === 'number') {
        await this._sendToActivePage('Emulation.setGeolocationOverride', {
          latitude: opts.latitude,
          longitude: opts.longitude,
          accuracy: Number(opts.accuracy) || 50,
        });
        applied.geolocation = { latitude: opts.latitude, longitude: opts.longitude };
      }
      if (opts.timezoneId) {
        await this._sendToActivePage('Emulation.setTimezoneOverride', { timezoneId: opts.timezoneId });
        applied.timezoneId = opts.timezoneId;
      }
      if (opts.locale) {
        await this._sendToActivePage('Emulation.setLocaleOverride', { locale: opts.locale }).catch(() => {});
        applied.locale = opts.locale;
      }
      if (typeof opts.offline === 'boolean') {
        await this._sendToActivePage('Network.emulateNetworkConditions', {
          offline: opts.offline,
          latency: Number(opts.latencyMs) || 0,
          downloadThroughput: opts.offline ? 0 : -1,
          uploadThroughput: opts.offline ? 0 : -1,
        });
        applied.offline = opts.offline;
      }
      return { emulated: true, applied };
    }

    throw new Error(`Unsupported diagnostics action: ${action}`);
  }

  async session(opts = {}) {
    const state = await this.ensureConnected();
    const action = opts.action || 'dialog_status';

    if (action === 'dialog_status') {
      return {
        dialogPolicy: this.dialogPolicy,
        armedNextDialog: this.nextDialogAction,
        pendingDialog: state.pendingDialog,
        recentDialogs: state.dialogs.slice(-20),
      };
    }

    if (action === 'set_dialog_policy') {
      const policy = opts.dialogPolicy;
      if (!['auto_dismiss', 'auto_accept', 'manual'].includes(policy)) {
        throw new Error('dialogPolicy must be one of "auto_dismiss", "auto_accept", "manual"');
      }
      this.dialogPolicy = policy;
      return { dialogPolicy: this.dialogPolicy };
    }

    if (action === 'arm_dialog') {
      this.nextDialogAction = {
        accept: opts.accept !== false,
        promptText: typeof opts.promptText === 'string' ? opts.promptText : '',
      };
      return { armedNextDialog: this.nextDialogAction };
    }

    if (action === 'handle_dialog') {
      const params = { accept: opts.accept !== false };
      if (params.accept && typeof opts.promptText === 'string') {
        params.promptText = opts.promptText;
      }
      await this._sendToActivePage('Page.handleJavaScriptDialog', params, 5000);
      if (state.pendingDialog) {
        state.pendingDialog.handled = true;
        state.pendingDialog.action = params.accept ? 'accepted' : 'dismissed';
        state.pendingDialog = null;
      }
      return { handled: true, accept: params.accept };
    }

    if (action === 'get_cookies') {
      const res = await this._sendToActivePage(
        'Network.getCookies',
        Array.isArray(opts.urls) && opts.urls.length ? { urls: opts.urls } : {}
      );
      return { count: (res.cookies || []).length, cookies: res.cookies || [] };
    }

    if (action === 'set_cookie') {
      if (!opts.cookie || !opts.cookie.name) throw new Error('cookie.name is required');
      const curUrl = (await this._evalRaw('location.href')).value;
      const cookieParam = {
        ...opts.cookie,
        ...(opts.cookie.url || opts.cookie.domain ? {} : { url: curUrl }),
      };
      const res = await this._sendToActivePage('Network.setCookie', cookieParam);
      return { success: Boolean(res.success), cookie: cookieParam };
    }

    if (action === 'clear_cookies') {
      await this._sendToActivePage('Network.clearBrowserCookies', {});
      return { clearedCookies: true };
    }

    if (action === 'get_storage') {
      const kind = opts.storageType === 'session' ? 'sessionStorage' : 'localStorage';
      const res = await this._evalRaw(`(() => {
        const s = window.${kind};
        const out = {};
        for (let i = 0; i < s.length; i++) {
          const k = s.key(i);
          out[k] = s.getItem(k);
        }
        return out;
      })()`);
      return { storageType: kind, entries: res?.value || {} };
    }

    if (action === 'set_storage') {
      const kind = opts.storageType === 'session' ? 'sessionStorage' : 'localStorage';
      const entries = opts.entries || {};
      const entriesJson = JSON.stringify(entries);
      await this._evalRaw(`(() => {
        const s = window.${kind};
        const data = ${entriesJson};
        for (const [k, v] of Object.entries(data)) {
          if (v === null) s.removeItem(k);
          else s.setItem(k, String(v));
        }
        return true;
      })()`);
      return { storageType: kind, updatedKeys: Object.keys(entries) };
    }

    if (action === 'export_state') {
      const cookiesRes = await this._sendToActivePage('Network.getCookies', {});
      const originRes = await this._evalRaw(`(() => {
        const ls = {};
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          ls[k] = localStorage.getItem(k);
        }
        return { origin: location.origin, localStorage: ls };
      })()`);
      const exported = {
        exportedAt: new Date().toISOString(),
        cookies: cookiesRes.cookies || [],
        origins: originRes?.value ? [originRes.value] : [],
      };
      if (opts.statePath) {
        const dest = path.resolve(opts.statePath);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, JSON.stringify(exported, null, 2), 'utf8');
        return { savedTo: dest, cookieCount: exported.cookies.length, originsCount: exported.origins.length };
      }
      return exported;
    }

    if (action === 'import_state') {
      let data = opts.stateData;
      if (!data && opts.statePath) {
        data = JSON.parse(fs.readFileSync(path.resolve(opts.statePath), 'utf8'));
      }
      if (!data) throw new Error('statePath or stateData is required for import_state');
      let importedCookies = 0;
      for (const c of data.cookies || []) {
        await this._sendToActivePage('Network.setCookie', c).catch(() => {});
        importedCookies++;
      }
      let importedStorageKeys = 0;
      const currentOrigin = (await this._evalRaw('location.origin')).value;
      for (const orig of data.origins || []) {
        if (orig.origin === currentOrigin && orig.localStorage) {
          const json = JSON.stringify(orig.localStorage);
          await this._evalRaw(`(() => {
            for (const [k, v] of Object.entries(${json})) localStorage.setItem(k, String(v));
          })()`);
          importedStorageKeys += Object.keys(orig.localStorage).length;
        }
      }
      return { importedCookies, importedStorageKeys };
    }

    throw new Error(`Unsupported session action: ${action}`);
  }
}

// ===== src/tool_schemas.mjs =====
const TOOL_DEFINITIONS = [
  {
    name: 'browser_status',
    description:
      'Detect installed local Microsoft Edge and Google Chrome executables/versions, inspect live default-profile DevToolsActivePort availability, and show current connection mode and open tabs.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'browser_launch',
    description:
      'Launch or attach to local Microsoft Edge or Google Chrome. Default mode="managed" opens/reuses a persistent dedicated local browser window (no prompt, survives restarts). Use mode="attach" to connect to an already-running personal Edge/Chrome via DevToolsActivePort, port, or wsEndpoint.',
    inputSchema: {
      type: 'object',
      properties: {
        browser: {
          type: 'string',
          enum: ['auto', 'edge', 'chrome'],
          description: 'Which local browser to control. Defaults to "auto" (prefers Edge if installed, otherwise Chrome).',
        },
        mode: {
          type: 'string',
          enum: ['managed', 'attach'],
          description: '"managed" (default) launches a persistent isolated profile window; "attach" connects to a running Edge/Chrome.',
        },
        headless: {
          type: 'boolean',
          description: 'Run managed browser in headless mode. Defaults to false (visible desktop window).',
        },
        profileName: {
          type: 'string',
          description: 'Persistent profile name under managed mode (default: "default").',
        },
        userDataDir: {
          type: 'string',
          description: 'Optional custom user-data-dir path.',
        },
        executablePath: {
          type: 'string',
          description: 'Optional explicit path to msedge.exe or chrome.exe.',
        },
        startUrl: {
          type: 'string',
          description: 'Optional initial URL to open.',
        },
        windowWidth: {
          type: 'integer',
          description: 'Initial browser window width in pixels (default 1366).',
        },
        windowHeight: {
          type: 'integer',
          description: 'Initial browser window height in pixels (default 900).',
        },
        proxyServer: {
          type: 'string',
          description: 'Optional proxy server URL (e.g. http://127.0.0.1:7890).',
        },
        ignoreHTTPSErrors: {
          type: 'boolean',
          description: 'Ignore self-signed TLS/HTTPS certificate errors.',
        },
        extraArgs: {
          type: 'array',
          items: { type: 'string' },
          description: 'Additional Chromium command-line flags.',
        },
        forceRestart: {
          type: 'boolean',
          description: 'Restart managed browser even if one is already running.',
        },
        port: {
          type: 'integer',
          description: 'For attach mode: remote debugging port (supports both /json/version and Edge/Chrome 144+ DevToolsActivePort).',
        },
        wsEndpoint: {
          type: 'string',
          description: 'For attach mode: explicit ws://127.0.0.1:<port>/devtools/browser/<id> endpoint.',
        },
        connectTimeoutMs: {
          type: 'integer',
          description: 'For attach mode: handshake timeout in ms while waiting for user remote-debugging approval (default 60000).',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'browser_close',
    description:
      'Close the active tab (default) or shut down the managed browser (closeBrowser: true). For attach mode, safely detaches without killing the user personal browser unless forceCloseAttached: true.',
    inputSchema: {
      type: 'object',
      properties: {
        closeBrowser: {
          type: 'boolean',
          description: 'Set true to close the entire managed browser (or detach from attached browser). Default false closes active tab.',
        },
        forceCloseAttached: {
          type: 'boolean',
          description: 'Explicitly allow closing an attached personal browser process when closeBrowser is true.',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'browser_tabs',
    description: 'List, create, switch, or close tabs in the connected local Edge/Chrome browser.',
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['list', 'new', 'switch', 'close'],
          description: 'Tab operation to execute.',
        },
        url: {
          type: 'string',
          description: 'URL to open when action="new".',
        },
        targetId: {
          type: 'string',
          description: 'Target tab ID for switch/close.',
        },
        index: {
          type: 'integer',
          description: '0-based tab index for switch/close.',
        },
        match: {
          type: 'string',
          description: 'Case-insensitive URL or title substring to match for switch/close.',
        },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  {
    name: 'browser_navigate',
    description:
      'Navigate the active tab to a URL or go back/forward/reload. Automatically launches local Edge/Chrome in managed mode if not yet connected.',
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['goto', 'back', 'forward', 'reload'],
          description: 'Navigation action (default: "goto").',
        },
        url: {
          type: 'string',
          description: 'Target URL (required for action="goto").',
        },
        waitUntil: {
          type: 'string',
          enum: ['load', 'domcontentloaded', 'networkidle', 'none'],
          description: 'Wait condition after navigation (default: "load").',
        },
        timeoutMs: {
          type: 'integer',
          description: 'Navigation timeout in milliseconds (default 30000).',
        },
        ignoreCache: {
          type: 'boolean',
          description: 'Bypass cache when action="reload".',
        },
        includeSnapshot: {
          type: 'boolean',
          description: 'If true, immediately return an interactive [eN] DOM snapshot after navigation.',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'browser_snapshot',
    description:
      'Capture a structured page snapshot with stable in-memory interactive element refs ([e1], [e2], ...) across main DOM, open Shadow DOMs, and same-origin iframes without mutating page attributes. Optional annotateScreenshot overlays visual [eN] badges.',
    inputSchema: {
      type: 'object',
      properties: {
        mode: {
          type: 'string',
          enum: ['interactive', 'full', 'text', 'html'],
          description: 'Snapshot detail mode (default: "interactive").',
        },
        rootSelector: {
          type: 'string',
          description: 'Optional CSS selector to scope snapshot to a specific container/dialog/table.',
        },
        maxChars: {
          type: 'integer',
          description: 'Maximum text length returned (default 24000).',
        },
        annotateScreenshot: {
          type: 'boolean',
          description: 'If true, temporarily draws Set-of-Marks [eN] visual badges, captures screenshot, removes overlay, and returns both text and image.',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'browser_click',
    description:
      'Click an element located by snapshot ref (e.g. "e5"), CSS selector (supports ">>>" shadow-piercing), visible text, XPath, or viewport coordinates (x, y) using trusted CDP mouse events.',
    inputSchema: {
      type: 'object',
      properties: {
        ref: { type: 'string', description: 'Element ref ID from browser_snapshot (e.g. "e3").' },
        selector: { type: 'string', description: 'CSS selector (supports ">>>" for Shadow DOM / iframe piercing).' },
        role: { type: 'string', description: 'ARIA or implicit HTML role filter (e.g. "button", "tab", "switch", "link", "menuitem"). Often combined with text.' },
        text: { type: 'string', description: 'Visible text, aria-label, or placeholder match.' },
        exact: { type: 'boolean', description: 'Exact text match when using text locator.' },
        nth: { type: 'integer', description: '0-based match index when multiple elements match.' },
        xpath: { type: 'string', description: 'XPath selector.' },
        x: { type: 'number', description: 'Direct viewport X coordinate.' },
        y: { type: 'number', description: 'Direct viewport Y coordinate.' },
        button: { type: 'string', enum: ['left', 'right', 'middle'], description: 'Mouse button (default "left").' },
        clickCount: { type: 'integer', description: '1 for single click, 2 for double click, 3 for triple click.' },
        modifiers: {
          type: 'array',
          items: { type: 'string', enum: ['Alt', 'Control', 'Meta', 'Shift'] },
          description: 'Modifier keys held during click.',
        },
        jsClick: { type: 'boolean', description: 'Fallback to DOM element.click() instead of CDP mouse coordinates.' },
        includeSnapshot: { type: 'boolean', description: 'Include refreshed interactive snapshot after click.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'browser_fill',
    description:
      'Focus and fill text into an input, textarea, or contenteditable element (compatible with React/Vue controlled inputs). Supports clearing, character-by-character typing delay, and pressing Enter.',
    inputSchema: {
      type: 'object',
      properties: {
        value: { type: 'string', description: 'Text value to type/insert.' },
        ref: { type: 'string', description: 'Element ref ID from browser_snapshot.' },
        selector: { type: 'string', description: 'CSS selector for the input.' },
        role: { type: 'string', description: 'ARIA or implicit HTML role filter (e.g. "textbox", "searchbox").' },
        labelText: { type: 'string', description: 'Label, aria-label, or placeholder text to locate the input.' },
        exact: { type: 'boolean', description: 'Exact match for labelText.' },
        nth: { type: 'integer', description: '0-based match index.' },
        xpath: { type: 'string', description: 'XPath selector.' },
        clear: { type: 'boolean', description: 'Clear existing content before typing (default true).' },
        typeDelayMs: { type: 'integer', description: 'Delay in ms per character (0 uses fast CDP Input.insertText).' },
        pressEnter: { type: 'boolean', description: 'Press Enter key after filling.' },
        includeSnapshot: { type: 'boolean', description: 'Include refreshed interactive snapshot after fill.' },
      },
      required: ['value'],
      additionalProperties: false,
    },
  },
  {
    name: 'browser_press_key',
    description:
      'Send trusted hardware-level keyboard keys or shortcuts via CDP (e.g. "Enter", "Escape", "Tab", "ArrowDown", "Control+a", "Control+v", "Shift+Tab", "Meta+k").',
    inputSchema: {
      type: 'object',
      properties: {
        key: { type: 'string', description: 'Key name or modifier combo (e.g. "Enter", "Control+a", "Shift+Tab").' },
        repeat: { type: 'integer', description: 'Number of times to press the key (default 1).' },
        delayMs: { type: 'integer', description: 'Delay between repeated presses in ms (default 30).' },
      },
      required: ['key'],
      additionalProperties: false,
    },
  },
  {
    name: 'browser_select',
    description: 'Select option(s) on a <select> dropdown element by values, visible labels, or 0-based indices.',
    inputSchema: {
      type: 'object',
      properties: {
        ref: { type: 'string' },
        selector: { type: 'string' },
        role: { type: 'string' },
        text: { type: 'string' },
        exact: { type: 'boolean' },
        nth: { type: 'integer' },
        xpath: { type: 'string' },
        values: { type: 'array', items: { type: 'string' }, description: 'Option value attributes to select.' },
        labels: { type: 'array', items: { type: 'string' }, description: 'Visible option text labels to select.' },
        indices: { type: 'array', items: { type: 'integer' }, description: '0-based option indices to select.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'browser_hover',
    description: 'Move mouse pointer over an element or coordinates to trigger CSS :hover menus and tooltips.',
    inputSchema: {
      type: 'object',
      properties: {
        ref: { type: 'string' },
        selector: { type: 'string' },
        role: { type: 'string' },
        text: { type: 'string' },
        exact: { type: 'boolean' },
        nth: { type: 'integer' },
        xpath: { type: 'string' },
        x: { type: 'number' },
        y: { type: 'number' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'browser_scroll',
    description: 'Scroll the page or a specific scrollable container by direction/pixels, jump to top/bottom, or scroll an element into view.',
    inputSchema: {
      type: 'object',
      properties: {
        direction: {
          type: 'string',
          enum: ['down', 'up', 'left', 'right', 'top', 'bottom', 'into_view'],
          description: 'Scroll direction or mode (default "down").',
        },
        amount: { type: 'integer', description: 'Pixels to scroll for up/down/left/right (default 600).' },
        ref: { type: 'string', description: 'Optional scrollable container ref (or element ref for into_view).' },
        selector: { type: 'string' },
        role: { type: 'string' },
        text: { type: 'string' },
        nth: { type: 'integer' },
        xpath: { type: 'string' },
        useWheel: { type: 'boolean', description: 'Use CDP mouseWheel event when scrolling the main viewport.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'browser_drag',
    description: 'Drag and drop from a source element/point to a destination element/point with smooth interpolated mouse steps and optional HTML5 drag events.',
    inputSchema: {
      type: 'object',
      properties: {
        fromRef: { type: 'string' },
        fromSelector: { type: 'string' },
        fromText: { type: 'string' },
        fromXpath: { type: 'string' },
        fromX: { type: 'number' },
        fromY: { type: 'number' },
        toRef: { type: 'string' },
        toSelector: { type: 'string' },
        toText: { type: 'string' },
        toXpath: { type: 'string' },
        toX: { type: 'number' },
        toY: { type: 'number' },
        steps: { type: 'integer', description: 'Interpolated mouse move steps (default 12).' },
        html5Drag: { type: 'boolean', description: 'Also synthesize HTML5 DragEvent sequence (default true).' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'browser_wait',
    description: 'Wait for a selector state, visible text, URL substring, network idle, custom JS predicate, or fixed sleepMs.',
    inputSchema: {
      type: 'object',
      properties: {
        selector: { type: 'string', description: 'CSS selector to wait for.' },
        state: {
          type: 'string',
          enum: ['visible', 'attached', 'hidden', 'detached'],
          description: 'Target element/text state (default "visible").',
        },
        text: { type: 'string', description: 'Text substring to wait for on the page.' },
        anyText: {
          type: 'array',
          items: { type: 'string' },
          description: 'Wait until ANY of these substrings appears on the page (returns matchedText and matchedIndex; ideal for racing completion vs error banners).',
        },
        urlContains: { type: 'string', description: 'URL substring to wait for.' },
        networkIdle: { type: 'boolean', description: 'Wait until no network requests are in-flight for 500ms.' },
        predicateJs: { type: 'string', description: 'Zero-arg JS function string returning truthy when ready, e.g. "() => window.ready === true".' },
        sleepMs: { type: 'integer', description: 'Fixed wait duration in ms.' },
        timeoutMs: { type: 'integer', description: 'Timeout in ms (default 15000).' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'browser_screenshot',
    description:
      'Capture viewport, full-page, or element screenshot (saved to disk AND returned inline as image with automatic <1MiB compression guard), or export current page as PDF (asPdf: true).',
    inputSchema: {
      type: 'object',
      properties: {
        fullPage: { type: 'boolean', description: 'Capture entire scrollable page.' },
        format: { type: 'string', enum: ['png', 'jpeg', 'webp'], description: 'Image format (default "png").' },
        quality: { type: 'integer', description: 'Compression quality 1-100 for jpeg/webp.' },
        ref: { type: 'string', description: 'Capture only this element ref.' },
        selector: { type: 'string', description: 'Capture only this CSS selector.' },
        role: { type: 'string', description: 'Optional ARIA/HTML role filter.' },
        text: { type: 'string' },
        xpath: { type: 'string' },
        savePath: { type: 'string', description: 'Optional destination file path.' },
        returnBase64: { type: 'boolean', description: 'Return inline image block to the model (default true).' },
        asPdf: { type: 'boolean', description: 'Export page as PDF via Page.printToPDF instead of image.' },
        landscape: { type: 'boolean', description: 'Landscape orientation when asPdf is true.' },
        printBackground: { type: 'boolean', description: 'Include background graphics in PDF (default true).' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'browser_upload_download',
    description:
      'Upload local files directly to <input type="file"> OR via intercepted native file chooser (triggerRef/triggerSelector), and manage/wait for browser downloads.',
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['upload', 'list_downloads', 'set_download_dir', 'wait_download'],
          description: 'Upload or download action.',
        },
        filePaths: {
          type: 'array',
          items: { type: 'string' },
          description: 'Local absolute file path(s) to upload (for action="upload").',
        },
        ref: { type: 'string', description: 'Direct <input type="file"> ref.' },
        selector: { type: 'string', description: 'Direct <input type="file"> CSS selector (default input[type="file"]).' },
        triggerRef: { type: 'string', description: 'Button ref that opens a native file chooser (upload) or starts a download (wait_download).' },
        triggerSelector: { type: 'string', description: 'Button CSS selector that triggers file chooser or download.' },
        triggerText: { type: 'string', description: 'Button text that triggers file chooser or download.' },
        downloadDir: { type: 'string', description: 'Target folder path for action="set_download_dir".' },
        timeoutMs: { type: 'integer', description: 'Timeout in ms.' },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  {
    name: 'browser_evaluate',
    description: 'Execute arbitrary synchronous or async JavaScript expression in the active page context and return the JSON-serialized result.',
    inputSchema: {
      type: 'object',
      properties: {
        expression: { type: 'string', description: 'JavaScript expression or IIFE to evaluate.' },
        awaitPromise: { type: 'boolean', description: 'Await returned Promises (default true).' },
      },
      required: ['expression'],
      additionalProperties: false,
    },
  },
  {
    name: 'browser_run_steps',
    description:
      'Execute a batch sequence of browser actions (navigate, click, fill, press_key, select, hover, scroll, drag, wait, evaluate, snapshot, screenshot) in one tool call for high-speed multi-step or bulk UI automation.',
    inputSchema: {
      type: 'object',
      properties: {
        steps: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              action: {
                type: 'string',
                enum: ['navigate', 'click', 'fill', 'press_key', 'select', 'hover', 'scroll', 'drag', 'wait', 'evaluate', 'snapshot', 'screenshot'],
              },
            },
            required: ['action'],
            additionalProperties: true,
          },
          description: 'Ordered array of step objects, each with an "action" field and that action parameters.',
        },
        stopOnError: {
          type: 'boolean',
          description: 'Stop executing remaining steps if a step fails (default true).',
        },
      },
      required: ['steps'],
      additionalProperties: false,
    },
  },
  {
    name: 'browser_diagnostics',
    description:
      'Inspect captured console logs/JS errors, network requests, and API response bodies, clear buffers, or emulate viewport/mobile/userAgent/colorScheme/geolocation/timezone/offline conditions.',
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['console', 'network', 'response_body', 'clear', 'emulate'],
          description: 'Diagnostic or emulation action.',
        },
        level: { type: 'string', description: 'Filter console logs by level (e.g. "error", "warning", "log").' },
        urlContains: { type: 'string', description: 'Filter network requests by URL substring.' },
        resourceType: { type: 'string', description: 'Filter network requests by type (Fetch, XHR, Document, Script, etc.).' },
        onlyErrors: { type: 'boolean', description: 'Only return failed or HTTP >=400 network requests.' },
        requestId: { type: 'string', description: 'Request ID from network listing for action="response_body".' },
        limit: { type: 'integer', description: 'Maximum entries to return (default 100).' },
        maxChars: { type: 'integer', description: 'Maximum response body characters to return.' },
        width: { type: 'integer', description: 'Emulated viewport width.' },
        height: { type: 'integer', description: 'Emulated viewport height.' },
        deviceScaleFactor: { type: 'number', description: 'Emulated DPR (default 1).' },
        mobile: { type: 'boolean', description: 'Enable mobile layout and touch emulation.' },
        userAgent: { type: 'string', description: 'Custom User-Agent string.' },
        colorScheme: { type: 'string', enum: ['light', 'dark'], description: 'Emulated prefers-color-scheme.' },
        latitude: { type: 'number' },
        longitude: { type: 'number' },
        accuracy: { type: 'number' },
        timezoneId: { type: 'string', description: 'IANA timezone ID (e.g. "Asia/Shanghai").' },
        locale: { type: 'string', description: 'BCP-47 locale (e.g. "zh-CN").' },
        offline: { type: 'boolean', description: 'Simulate offline network.' },
        latencyMs: { type: 'integer', description: 'Additional network latency in ms.' },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  {
    name: 'browser_session',
    description:
      'Manage JS alert/confirm/prompt dialogs (auto-dismiss deadlock protection, pre-arming next dialog, manual handling), Cookies, localStorage/sessionStorage, and storageState export/import.',
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: [
            'dialog_status',
            'set_dialog_policy',
            'arm_dialog',
            'handle_dialog',
            'get_cookies',
            'set_cookie',
            'clear_cookies',
            'get_storage',
            'set_storage',
            'export_state',
            'import_state',
          ],
          description: 'Session/dialog/storage action.',
        },
        dialogPolicy: {
          type: 'string',
          enum: ['auto_dismiss', 'auto_accept', 'manual'],
          description: 'Policy for JS dialogs (default "auto_dismiss").',
        },
        accept: { type: 'boolean', description: 'Accept (true) or dismiss (false) dialog.' },
        promptText: { type: 'string', description: 'Input text when accepting a JS prompt().' },
        urls: { type: 'array', items: { type: 'string' }, description: 'Optional URL filter for get_cookies.' },
        cookie: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            value: { type: 'string' },
            url: { type: 'string' },
            domain: { type: 'string' },
            path: { type: 'string' },
            secure: { type: 'boolean' },
            httpOnly: { type: 'boolean' },
            sameSite: { type: 'string', enum: ['Strict', 'Lax', 'None'] },
            expires: { type: 'number' },
          },
          required: ['name', 'value'],
          additionalProperties: true,
        },
        storageType: { type: 'string', enum: ['local', 'session'], description: 'Storage kind (default "local").' },
        entries: { type: 'object', additionalProperties: true, description: 'Key-value map to write to storage (null removes key).' },
        statePath: { type: 'string', description: 'JSON file path for export_state / import_state.' },
        stateData: { type: 'object', additionalProperties: true, description: 'Inline state JSON for import_state.' },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
];

async function dispatchTool(manager, name, args = {}) {
  switch (name) {
    case 'browser_status':
      return manager.status();
    case 'browser_launch':
      return manager.launch(args);
    case 'browser_close':
      return manager.close(args);
    case 'browser_tabs':
      return manager.tabs(args);
    case 'browser_navigate':
      return manager.navigate(args);
    case 'browser_snapshot':
      return manager.snapshot(args);
    case 'browser_click':
      return manager.click(args);
    case 'browser_fill':
      return manager.fill(args);
    case 'browser_press_key':
      return manager.pressKey(args);
    case 'browser_select':
      return manager.select(args);
    case 'browser_hover':
      return manager.hover(args);
    case 'browser_scroll':
      return manager.scroll(args);
    case 'browser_drag':
      return manager.drag(args);
    case 'browser_wait':
      return manager.wait(args);
    case 'browser_screenshot':
      return manager.screenshot(args);
    case 'browser_upload_download':
      return manager.uploadDownload(args);
    case 'browser_evaluate':
      return manager.evaluate(args);
    case 'browser_run_steps':
      return manager.runSteps(args);
    case 'browser_diagnostics':
      return manager.diagnostics(args);
    case 'browser_session':
      return manager.session(args);
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

function formatMcpToolResult(rawResult) {
  if (!rawResult || typeof rawResult !== 'object') {
    return {
      content: [{ type: 'text', text: String(rawResult ?? 'OK') }],
      isError: false,
    };
  }

  const content = [];
  const copy = { ...rawResult };
  const image = copy.image;
  delete copy.image;

  // Compact text representation: for snapshot results, lead with the readable snapshot text
  if (typeof copy.text === 'string' && Array.isArray(copy.elements)) {
    const meta = { ...copy };
    const snapText = meta.text;
    delete meta.text;
    delete meta.elements;
    content.push({
      type: 'text',
      text: `${snapText}\n\n${JSON.stringify(meta)}`,
    });
  } else {
    content.push({
      type: 'text',
      text: JSON.stringify(copy, null, 2),
    });
  }

  if (image && image.data && image.mimeType) {
    content.push({
      type: 'image',
      data: image.data,
      mimeType: image.mimeType,
    });
  }

  return { content, isError: false };
}

// ===== Unified MCP / CLI Entrypoint =====
const BUNDLE_VERSION = "1.1.0";
const SUPPORTED_PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const SERVER_INSTRUCTIONS = `Controls the user's local Microsoft Edge or Google Chrome browser via native Chrome DevTools Protocol (CDP) with full feature parity to Antigravity's built-in browser.`;

class StdioMcpServer {
  constructor(manager) {
    this.manager = manager;
    this.framing = 'newline';
    this.framingDetected = false;
    this.buffer = Buffer.alloc(0);
  }
  sendMessage(msg) {
    const json = JSON.stringify(msg);
    if (this.framing === 'content-length') {
      process.stdout.write(`Content-Length: ${Buffer.byteLength(json, 'utf8')}\r\n\r\n${json}`);
    } else {
      process.stdout.write(`${json}\n`);
    }
  }
  sendResult(id, result) { this.sendMessage({ jsonrpc: '2.0', id, result }); }
  sendError(id, code, message) { this.sendMessage({ jsonrpc: '2.0', id, error: { code, message } }); }
  async handleRequest(msg) {
    if (!msg || typeof msg !== 'object') return;
    const { id, method, params = {} } = msg;
    if (id === undefined || id === null) return;
    try {
      if (method === 'initialize') {
        const cv = params?.protocolVersion;
        const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.includes(cv) ? cv : '2025-03-26';
        this.sendResult(id, {
          protocolVersion,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'local-browser-cdp', version: BUNDLE_VERSION },
          instructions: SERVER_INSTRUCTIONS,
        });
        return;
      }
      if (method === 'ping') { this.sendResult(id, {}); return; }
      if (method === 'tools/list') { this.sendResult(id, { tools: TOOL_DEFINITIONS }); return; }
      if (method === 'tools/call') {
        const toolName = params?.name;
        const toolArgs = params?.arguments || {};
        try {
          const raw = await dispatchTool(this.manager, toolName, toolArgs);
          this.sendResult(id, formatMcpToolResult(raw));
        } catch (err) {
          this.sendResult(id, { content: [{ type: 'text', text: `Error in ${toolName}: ${err?.message || String(err)}` }], isError: true });
        }
        return;
      }
      if (method === 'resources/list') { this.sendResult(id, { resources: [] }); return; }
      if (method === 'prompts/list') { this.sendResult(id, { prompts: [] }); return; }
      this.sendError(id, -32601, `Method not found: ${method}`);
    } catch (err) {
      this.sendError(id, -32603, err?.message || 'Internal server error');
    }
  }
  _processBuffer() {
    while (this.buffer.length > 0) {
      if (!this.framingDetected) {
        let start = 0;
        while (start < this.buffer.length && (this.buffer[start] === 0x0a || this.buffer[start] === 0x0d || this.buffer[start] === 0x20 || this.buffer[start] === 0x09)) start++;
        if (start > 0) this.buffer = this.buffer.subarray(start);
        if (this.buffer.length === 0) return;
        const prefix = this.buffer.subarray(0, Math.min(24, this.buffer.length)).toString('ascii');
        if (/^Content-Length:/i.test(prefix)) { this.framing = 'content-length'; this.framingDetected = true; }
        else if (prefix.startsWith('{') || prefix.startsWith('[')) { this.framing = 'newline'; this.framingDetected = true; }
        else if (this.buffer.length < 16 && this.buffer.indexOf(0x0a) === -1) return;
        else { this.framing = 'newline'; this.framingDetected = true; }
      }
      if (this.framing === 'content-length') {
        const sepIdx = this.buffer.indexOf('\r\n\r\n');
        const altIdx = sepIdx === -1 ? this.buffer.indexOf('\n\n') : -1;
        const headerEnd = sepIdx !== -1 ? sepIdx : altIdx;
        const sepLen = sepIdx !== -1 ? 4 : 2;
        if (headerEnd === -1) return;
        const match = this.buffer.subarray(0, headerEnd).toString('ascii').match(/Content-Length:\s*(\d+)/i);
        if (!match) { this.buffer = this.buffer.subarray(headerEnd + sepLen); continue; }
        const len = Number.parseInt(match[1], 10);
        if (this.buffer.length < headerEnd + sepLen + len) return;
        const body = this.buffer.subarray(headerEnd + sepLen, headerEnd + sepLen + len).toString('utf8');
        this.buffer = this.buffer.subarray(headerEnd + sepLen + len);
        this._dispatch(body);
      } else {
        const nlIdx = this.buffer.indexOf(0x0a);
        if (nlIdx === -1) return;
        const line = this.buffer.subarray(0, nlIdx).toString('utf8').trim();
        this.buffer = this.buffer.subarray(nlIdx + 1);
        if (!line) continue;
        this._dispatch(line);
      }
    }
  }
  _dispatch(text) {
    try {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) parsed.forEach((item) => void this.handleRequest(item));
      else void this.handleRequest(parsed);
    } catch (err) {
      this.sendError(null, -32700, `Parse error: ${err.message}`);
    }
  }
  start() {
    process.stdin.on('data', (chunk) => {
      this.buffer = Buffer.concat([this.buffer, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)]);
      this._processBuffer();
    });
    process.stdin.on('end', () => { this.manager.cdp.close(); process.exit(0); });
    process.on('SIGINT', () => { this.manager.cdp.close(); process.exit(0); });
    process.on('SIGTERM', () => { this.manager.cdp.close(); process.exit(0); });
  }
}

function parseEntryArgs(argv) {
  let dataDir = null;
  let mcpMode = false;
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--mcp') mcpMode = true;
    else if (a.startsWith('--data-dir=')) dataDir = a.slice('--data-dir='.length);
    else if (a === '--data-dir' && argv[i + 1]) dataDir = argv[++i];
    else positional.push(a);
  }
  return { dataDir, mcpMode, positional };
}

async function runMain() {
  const { dataDir, mcpMode, positional } = parseEntryArgs(process.argv.slice(2));
  if (mcpMode) {
    const manager = new BrowserManager({ dataDir });
    const server = new StdioMcpServer(manager);
    server.start();
    return;
  }

  const cmd = positional[0] || 'doctor';
  if (cmd === '--version' || cmd === '-v' || cmd === 'version') {
    console.log(JSON.stringify({ name: 'local-browser-cli', version: BUNDLE_VERSION, nodeVersion: process.version }, null, 2));
    return;
  }
  if (cmd === '--help' || cmd === '-h' || cmd === 'help') {
    console.log([
      `local-browser-cli v${BUNDLE_VERSION} (standalone zero-dep bundle)`,
      '',
      'Usage:',
      '  node local-browser-cli.mjs doctor [--data-dir <dir>]',
      '  node local-browser-cli.mjs status [--data-dir <dir>]',
      '  node local-browser-cli.mjs tools',
      '  node local-browser-cli.mjs call <toolName> [jsonArgs]',
      '  node local-browser-cli.mjs close [--browser]',
      '  node local-browser-cli.mjs --mcp [--data-dir <dir>]',
    ].join('\n'));
    return;
  }

  const manager = new BrowserManager({ dataDir });
  try {
    if (cmd === 'doctor' || cmd === 'status') {
      const status = await manager.status();
      console.log(JSON.stringify({
        ok: Boolean(status.detectedBrowsers.edge.installed || status.detectedBrowsers.chrome.installed),
        nodeVersion: process.version,
        platform: process.platform,
        hasNativeWebSocket: typeof WebSocket === 'function',
        hasNativeFetch: typeof fetch === 'function',
        ...status,
      }, null, 2));
      return;
    }
    if (cmd === 'tools') {
      console.log(JSON.stringify(TOOL_DEFINITIONS.map((t) => ({ name: t.name, description: t.description })), null, 2));
      return;
    }
    if (cmd === 'call') {
      const toolName = positional[1];
      if (!toolName) throw new Error('Usage: node local-browser-cli.mjs call <toolName> [jsonArgs]');
      const args = positional[2] ? JSON.parse(positional.slice(2).join(' ')) : {};
      const res = await dispatchTool(manager, toolName, args);
      if (res && res.image) res.image = { mimeType: res.image.mimeType, base64Length: res.image.data.length };
      console.log(JSON.stringify(res, null, 2));
      return;
    }
    if (cmd === 'close') {
      const res = await manager.close({ closeBrowser: positional.includes('--browser') });
      console.log(JSON.stringify(res, null, 2));
      return;
    }
    throw new Error(`Unknown command "${cmd}". Use --help for usage.`);
  } finally {
    manager.cdp.close();
  }
}

runMain().catch((err) => {
  console.error(JSON.stringify({ ok: false, error: err?.message || String(err) }, null, 2));
  process.exit(1);
});
