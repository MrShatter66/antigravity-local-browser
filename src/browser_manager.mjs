import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { CdpClient } from './cdp_client.mjs';
import {
  detectBrowsers,
  isTcpPortOpen,
  readDevToolsActivePort,
  resolveBrowserChoice,
} from './browser_finder.mjs';
import { parseKeyCombo, parseModifiersList } from './key_definitions.mjs';
import {
  REMOVE_OVERLAY_EXPRESSION,
  buildHtml5DragExpression,
  buildLocateElementObjectExpression,
  buildPrepareInputExpression,
  buildResolveTargetExpression,
  buildScrollExpression,
  buildSelectExpression,
  buildSnapshotExpression,
  buildVerifyOrSetInputExpression,
  buildWaitSelectorExpression,
} from './dom_injected.mjs';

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

export class BrowserManager {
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
