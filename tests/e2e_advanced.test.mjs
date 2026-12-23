import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  detectBrowsers,
  isTcpPortOpen,
  readDevToolsActivePort,
} from '../src/browser_finder.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SERVER_PATH = path.resolve(__dirname, '../src/mcp_server.mjs');

// Nested renderer AppContainers cannot start in the restricted Windows test host.
// Only use this for headless, temporary profiles serving loopback fixtures.
const EDGE_TEST_ARGS = process.platform === 'win32' && process.env.CODEX_SANDBOX_NETWORK_DISABLED === '1'
  ? ['--disable-features=RendererAppContainer', '--disable-background-networking', '--disable-extensions']
  : [];

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function safeRmDir(dirPath) {
  for (let i = 0; i < 15; i++) {
    try {
      fs.rmSync(dirPath, { recursive: true, force: true });
      return;
    } catch (err) {
      if (i === 14) throw err;
      await sleep(200);
    }
  }
}

class McpTestClient {
  constructor(dataDir, serverArgs = [SERVER_PATH]) {
    this.child = spawn(process.execPath, [...serverArgs, `--data-dir=${dataDir}`], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.nextId = 1;
    this.pending = new Map();
    this.buf = '';
    this.stderr = '';

    this.child.stderr.on('data', (d) => {
      this.stderr += d.toString('utf8');
    });
    this.child.stdout.setEncoding('utf8');
    this.child.stdout.on('data', (d) => {
      this.buf += d;
      const lines = this.buf.split('\n');
      this.buf = lines.pop() || '';
      for (const line of lines) {
        if (!line.trim()) continue;
        const msg = JSON.parse(line);
        const p = this.pending.get(msg.id);
        if (p) {
          this.pending.delete(msg.id);
          clearTimeout(p.timer);
          if (msg.error) p.reject(new Error(msg.error.message));
          else p.resolve(msg.result);
        }
      }
    });
  }

  request(method, params = {}, timeoutMs = 25000) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`MCP request ${method} timed out after ${timeoutMs}ms. stderr=${this.stderr}`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
  }

  async expectToolError(name, args, pattern) {
    const result = await this.request('tools/call', { name, arguments: args });
    assert.equal(result.isError, true, `Expected ${name} to fail`);
    assert.equal(result.content.length, 1);
    const [block] = result.content;
    assert.equal(block.type, 'text');
    assert.ok(block.text.startsWith(`Error in ${name}: `), block.text);
    assert.match(block.text, pattern);
    return block.text;
  }

  async callTool(name, args = {}) {
    const res = await this.request('tools/call', { name, arguments: args });
    assert.equal(res.isError, false, `Tool ${name} returned error: ${res.content?.[0]?.text}`);
    const textBlock = res.content.find((c) => c.type === 'text');
    const imageBlock = res.content.find((c) => c.type === 'image');
    let parsed = null;
    if (textBlock) {
      try {
        parsed = JSON.parse(textBlock.text);
      } catch {
        parsed = textBlock.text;
      }
    }
    return { raw: res, text: textBlock?.text || '', parsed, image: imageBlock || null };
  }

  close() {
    this.child.stdin.end();
    this.child.kill();
  }
}

test('browser_launch reports a custom attach timeout on a stalled WebSocket upgrade', { timeout: 20000 }, async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-stalled-'));
  const client = new McpTestClient(dataDir);
  const server = http.createServer();
  let upgrade;
  server.on('upgrade', (_req, socket) => {
    upgrade = socket;
    socket.on('error', () => {});
    // Intentionally withhold the upgrade response until the client times out.
  });
  try {
    await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
    const listed = await client.request('tools/list');
    const launch = listed.tools.find((tool) => tool.name === 'browser_launch');
    assert.equal(launch.inputSchema.properties.connectTimeoutMs.type, 'integer');
    const wsEndpoint = `ws://127.0.0.1:${server.address().port}/devtools/browser`;
    const connectTimeoutMs = 5200;
    const error = await client.expectToolError('browser_launch', {
      mode: 'attach', wsEndpoint, connectTimeoutMs,
    }, /连接本地已运行浏览器失败/);
    assert.ok(upgrade, 'The WebSocket handshake must have reached the fixture');
    assert.ok(error.includes(`Timed out after ${connectTimeoutMs}ms connecting to CDP WebSocket: ${wsEndpoint}`), error);
    assert.equal((await client.callTool('browser_status')).parsed.connected, false);
  } finally {
    upgrade?.destroy();
    server.close();
    client.close();
    await safeRmDir(dataDir);
  }
});

const PAGE_A_HTML = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Advanced Page A</title>
  <style>
    body { font-family: sans-serif; margin: 16px; }
    #rich-editor { border: 1px solid #444; padding: 8px; min-height: 40px; }
    #spacer { height: 1800px; background: linear-gradient(#f8fafc, #e2e8f0); }
    #far-card { width: 240px; height: 90px; background: #0ea5e9; color: #fff; padding: 12px; font-weight: bold; }
  </style>
</head>
<body>
  <h1>Advanced E2E Page A</h1>
  <div id="rich-editor" contenteditable="true" aria-label="Rich Editor"><p>Initial</p><span> Child</span></div>

  <select id="multi-opt">
    <option value="opt1">Option 1</option>
    <option value="opt2">Option 2</option>
    <option value="opt3">Option 3</option>
    <option value="opt4">Option 4</option>
    <option value="opt5">Option 5</option>
  </select>

  <div id="aria-list" role="listbox">
    <div id="aria-opt-1" role="option" tabindex="0">Custom ARIA Option</div>
  </div>

  <div id="delayed-shadow-host"></div>
  <button id="manual-confirm-btn">Manual Confirm</button>
  <span id="manual-confirm-out">none</span>

  <iframe id="shadow-iframe" src="/iframe-shadow.html" style="width:320px;height:80px;border:1px solid #999;"></iframe>
  <span id="iframe-shadow-count">0</span>

  <canvas id="noise-canvas" width="1100" height="900" style="display:block;margin-top:12px;"></canvas>

  <div id="spacer"></div>
  <div id="far-card">Scrolled Far Card</div>

  <script>
    window.__readyFlag = false;
    setTimeout(() => {
      window.__readyFlag = true;
      const host = document.getElementById('delayed-shadow-host');
      const sr = host.attachShadow({ mode: 'open' });
      const b = document.createElement('button');
      b.id = 'late-shadow-btn';
      b.textContent = 'Late Shadow Button';
      sr.appendChild(b);
    }, 350);

    document.getElementById('manual-confirm-btn').addEventListener('click', () => {
      const ok = window.confirm('Manual confirm?');
      document.getElementById('manual-confirm-out').textContent = 'manual:' + ok;
    });

    window.addEventListener('message', (ev) => {
      if (ev.data === 'iframe-shadow-clicked') {
        const el = document.getElementById('iframe-shadow-count');
        el.textContent = String(Number(el.textContent) + 1);
      }
    });

    // Draw high-entropy random noise on canvas to exceed 720KB PNG base64 threshold
    const canvas = document.getElementById('noise-canvas');
    const ctx = canvas.getContext('2d');
    const img = ctx.createImageData(canvas.width, canvas.height);
    const data = img.data;
    let seed = 1337;
    for (let i = 0; i < data.length; i += 4) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      data[i] = seed & 255;
      data[i + 1] = (seed >>> 8) & 255;
      data[i + 2] = (seed >>> 16) & 255;
      data[i + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
  </script>
</body>
</html>`;

const IFRAME_SHADOW_HTML = `<!doctype html>
<html>
<body style="margin:6px;">
  <div id="inner-shadow-host"></div>
  <script>
    const host = document.getElementById('inner-shadow-host');
    const sr = host.attachShadow({ mode: 'open' });
    const btn = document.createElement('button');
    btn.id = 'nested-shadow-btn';
    btn.textContent = 'Nested Iframe Shadow Click';
    btn.addEventListener('click', () => {
      window.parent.postMessage('iframe-shadow-clicked', '*');
    });
    sr.appendChild(btn);
  </script>
</body>
</html>`;

const PAGE_B_HTML = `<!doctype html>
<html>
<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><title>Advanced Page B</title></head>
<body><h1>Advanced E2E Page B</h1></body>
</html>`;

function startAdvancedFixtureServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      if (req.url === '/iframe-shadow.html') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(IFRAME_SHADOW_HTML);
        return;
      }
      if (req.url === '/page-b') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(PAGE_B_HTML);
        return;
      }
      if (req.url === '/slow-ping') {
        setTimeout(() => {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true }));
        }, 120);
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(PAGE_A_HTML);
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

test('Edge tool errors leave a usable managed session', { timeout: 60000 }, async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-boundaries-'));
  const { server, baseUrl } = await startAdvancedFixtureServer();
  const client = new McpTestClient(dataDir);
  const call = async (name, args) => (await client.callTool(name, args)).parsed;
  try {
    const launched = await call('browser_launch', {
      browser: 'edge', mode: 'managed', headless: true, extraArgs: EDGE_TEST_ARGS, profileName: 'boundaries',
    });
    assert.match(launched.connection.product, /Edg/i);

    await t.test('a fresh page has no history in either direction', async () => {
      await client.expectToolError('browser_navigate', {}, /url is required.*goto/);
      await client.expectToolError('browser_navigate', { action: 'jump' }, /Unknown navigate action: jump/);
      for (const action of ['back', 'forward']) {
        await client.expectToolError('browser_navigate', { action }, new RegExp(`Cannot navigate ${action}: at history boundary`));
      }
    });

    await t.test('unmatched switch and browser_close preserve the sole active tab', async () => {
      const before = await call('browser_tabs', { action: 'list' });
      assert.equal(before.tabs.length, 1);
      await client.expectToolError('browser_tabs', { action: 'switch', match: 'nonexistent tab' }, /No tab matched switch criteria/);
      const close = await call('browser_close', { closeBrowser: false });
      assert.equal(close.closedTab, false);
      assert.match(close.note, /Only 1 tab remains/);
      const after = await call('browser_tabs', { action: 'list' });
      assert.equal(after.tabs.length, 1);
      assert.equal(after.activeTargetId, before.activeTargetId);
    });

    await call('browser_navigate', { url: baseUrl, waitUntil: 'load' });
    await t.test('select, upload and dialog policy validate inputs', async () => {
      await client.expectToolError('browser_select', { selector: '#rich-editor', values: ['opt1'] }, /<div>, expected <select>/);
      await client.expectToolError('browser_select', { selector: '#multi-opt', values: ['missing'] }, /No <option> matched/);
      const current = await call('browser_evaluate', { expression: 'document.querySelector("#multi-opt").value' });
      assert.equal(current.value, 'opt1');
      const missing = path.join(dataDir, 'missing.txt');
      const error = await client.expectToolError('browser_upload_download', {
        action: 'upload', selector: 'input[type=file]', filePaths: [missing],
      }, /Upload file does not exist/);
      assert.ok(error.includes(missing));
      await client.expectToolError('browser_session', {
        action: 'set_dialog_policy', dialogPolicy: 'invalid',
      }, /dialogPolicy must be one of.*auto_dismiss.*auto_accept.*manual/);
    });

    await t.test('diagnostics requires a requestId and clears populated console and network buffers', async () => {
      const diagnostics = (action) => call('browser_diagnostics', { action });
      await client.expectToolError('browser_diagnostics', { action: 'response_body' }, /requestId is required.*response_body/);
      await call('browser_evaluate', { expression: `console.log('clear-marker'); fetch('/slow-ping').then(r => r.text())` });
      await call('browser_wait', { networkIdle: true, timeoutMs: 5000 });
      assert.ok((await diagnostics('console')).logs.some((entry) => entry.text.includes('clear-marker')));
      assert.ok((await diagnostics('network')).requests.some((entry) => entry.url.endsWith('/slow-ping')));
      assert.deepEqual(await diagnostics('clear'), { cleared: true });
      assert.deepEqual(await diagnostics('console'), { count: 0, logs: [] });
      assert.deepEqual(await diagnostics('network'), { count: 0, requests: [], inFlight: 0 });
    });

    for (const stopOnError of [true, false]) {
      await t.test(`run_steps stopOnError=${stopOnError} controls subsequent page mutations`, async () => {
        const steps = [
          { action: 'evaluate', expression: 'window.stepCounter = 0' },
          { action: 'select', selector: '#multi-opt', indices: [99] },
          { action: 'evaluate', expression: '++window.stepCounter' },
        ];
        const batch = await call('browser_run_steps', { steps, stopOnError });
        assert.equal(batch.completed, !stopOnError);
        assert.equal(batch.totalSteps, 3);
        assert.equal(batch.executedSteps, stopOnError ? 2 : 3);
        assert.deepEqual(batch.results.map((r) => r.ok), stopOnError ? [true, false] : [true, false, true]);
        assert.equal(batch.results[1].stepIndex, 1);
        assert.match(batch.results[1].error, /No <option> matched/);
        const counter = await call('browser_evaluate', { expression: 'window.stepCounter' });
        assert.equal(counter.value, stopOnError ? 0 : 1);
      });
    }

  } finally {
    try {
      await call('browser_close', { closeBrowser: true });
    } finally {
      client.close();
      server.close();
      await safeRmDir(dataDir);
    }
  }
});

for (const [entry, serverArgs] of [
  ['source', [SERVER_PATH]],
  ['standalone', [path.resolve(__dirname, '../releases/local-browser-cli.mjs'), '--mcp']],
]) {
  test(`Edge regressions via ${entry} MCP`, { timeout: 60000 }, async (t) => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-regression-'));
    const { server, baseUrl } = await startAdvancedFixtureServer();
    const client = new McpTestClient(dataDir, serverArgs);
    const call = async (name, args) => (await client.callTool(name, args)).parsed;
    const evaluate = async (expression) => (await call('browser_evaluate', { expression })).value;
    try {
      const launched = await call('browser_launch', {
        browser: 'edge', mode: 'managed', headless: true, extraArgs: EDGE_TEST_ARGS,
      });
      assert.match(launched.connection.product, /Edg/i);

      await t.test('run_steps defaults navigate to goto and honors explicit navAction', async () => {
        const url = `${baseUrl}/page-b`;
        const steps = [
          { action: 'navigate', url },
          { action: 'navigate', navAction: 'reload' },
          { action: 'evaluate', expression: 'performance.getEntriesByType("navigation")[0].type' },
        ];
        const batch = await call('browser_run_steps', { steps });
        assert.equal(batch.completed, true, JSON.stringify(batch.results));
        assert.equal(batch.executedSteps, steps.length);
        assert.deepEqual(batch.results.map((r) => r.ok), [true, true, true]);
        for (const step of batch.results.slice(0, 2)) {
          assert.equal(step.action, 'navigate');
          assert.equal(step.result.url, url);
          assert.equal(step.result.title, 'Advanced Page B');
        }
        assert.equal(batch.results[2].result.value, 'reload');
      });

      await t.test('literal space and Shift+space reach the focused input', async () => {
        await evaluate(`(() => {
          const input = document.body.appendChild(document.createElement('input'));
          input.id = 'space-test';
          input.focus();
        })()`);
        for (const [key, expected] of [[' ', ' '], ['Shift+ ', '  ']]) {
          await call('browser_press_key', { key });
          assert.equal(await evaluate('document.getElementById("space-test").value'), expected);
        }
      });

      await t.test('browser_tabs refuses to close the sole target and preserves in-page state', async () => {
        const before = await call('browser_tabs', { action: 'list' });
        assert.equal(before.tabs.length, 1);
        const targetId = before.tabs[0].targetId;
        assert.ok(targetId);
        assert.equal(before.activeTargetId, targetId);
        await evaluate('window.tabMarker = "keep this page"');
        const close = await call('browser_tabs', { action: 'close' });
        assert.equal(close.closedTab, false);
        assert.equal(close.activeTargetId, targetId);
        assert.deepEqual(close.tabs.map((tab) => tab.targetId), [targetId]);
        const after = await call('browser_tabs', { action: 'list' });
        assert.equal(after.activeTargetId, targetId);
        assert.deepEqual(after.tabs.map((tab) => tab.targetId), [targetId]);
        assert.equal(await evaluate('window.tabMarker'), 'keep this page');
      });
    } finally {
      try {
        await call('browser_close', { closeBrowser: true });
      } finally {
        client.close();
        server.close();
        await safeRmDir(dataDir);
      }
    }
  });
}

test('E2E Advanced 1: attach mode (port attach, safe non-destructive detach, DevToolsActivePort dir attach, forceCloseAttached)', { timeout: 60000 }, async () => {
  const { server, baseUrl } = await startAdvancedFixtureServer();
  const detected = await detectBrowsers();
  assert.equal(detected.edge.installed, true, 'Edge must be installed for attach test');

  const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-attach-data-'));
  const extProfileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-ext-edge-'));

  const extChild = spawn(
    detected.edge.executablePath,
    [
      '--headless=new',
      ...EDGE_TEST_ARGS,
      '--remote-debugging-port=0',
      `--user-data-dir=${extProfileDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      `${baseUrl}/page-b`,
    ],
    { detached: true, stdio: 'ignore', windowsHide: true }
  );
  extChild.unref();

  const client = new McpTestClient(tmpDataDir);
  try {
    let dt = null;
    for (let i = 0; i < 80; i++) {
      dt = readDevToolsActivePort(extProfileDir);
      if (dt && (await isTcpPortOpen(dt.port, '127.0.0.1', 300))) break;
      dt = null;
      await sleep(100);
    }
    assert.ok(dt, 'External Edge did not write listening DevToolsActivePort');

    await client.request('initialize', { protocolVersion: '2025-03-26' });

    // 1. Attach by port (HTTP /json/version path)
    const attachedByPort = await client.callTool('browser_launch', {
      mode: 'attach',
      port: dt.port,
    });
    assert.equal(attachedByPort.parsed.connected, true);
    assert.equal(attachedByPort.parsed.connection.mode, 'attach');

    await client.callTool('browser_wait', { text: 'Advanced E2E Page B', timeoutMs: 8000 });
    await client.callTool('browser_evaluate', { expression: `window.__attachMarker = 'still-alive-123'` });

    // 2. Non-destructive detach (closeBrowser: true without forceCloseAttached)
    const detached = await client.callTool('browser_close', { closeBrowser: true });
    assert.equal(detached.parsed.detached, true);
    assert.equal(detached.parsed.closedBrowser, false);

    // Verify external Edge process is still alive and listening on dt.port
    await sleep(250);
    assert.equal(await isTcpPortOpen(dt.port, '127.0.0.1', 500), true, 'External Edge should remain alive after safe detach');

    // 3. Re-attach via DevToolsActivePort userDataDir pathway
    const attachedByDir = await client.callTool('browser_launch', {
      mode: 'attach',
      userDataDir: extProfileDir,
    });
    assert.equal(attachedByDir.parsed.connected, true);
    const marker = await client.callTool('browser_evaluate', { expression: `window.__attachMarker` });
    assert.equal(marker.parsed.value, 'still-alive-123');

    // 4. Explicit forceCloseAttached shuts down external browser
    const closed = await client.callTool('browser_close', {
      closeBrowser: true,
      forceCloseAttached: true,
    });
    assert.equal(closed.parsed.closedBrowser, true);

    let stillListening = true;
    for (let i = 0; i < 25; i++) {
      stillListening = await isTcpPortOpen(dt.port, '127.0.0.1', 200);
      if (!stillListening) break;
      await sleep(150);
    }
    assert.equal(stillListening, false, 'External Edge should have shut down after forceCloseAttached: true');
  } finally {
    client.close();
    server.close();
    try {
      process.kill(extChild.pid);
    } catch {
      // already closed
    }
    await sleep(600);
    await safeRmDir(tmpDataDir);
    await safeRmDir(extProfileDir);
  }
});

test('E2E Advanced 2: managed browser persists and reconnects cleanly across MCP server restart', { timeout: 60000 }, async () => {
  const { server, baseUrl } = await startAdvancedFixtureServer();
  const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-reconnect-data-'));

  let client1 = new McpTestClient(tmpDataDir);
  let client2 = null;
  try {
    await client1.request('initialize', { protocolVersion: '2025-03-26' });
    await client1.callTool('browser_launch', {
      browser: 'edge',
      mode: 'managed',
      headless: true,
      extraArgs: EDGE_TEST_ARGS,
      profileName: 'persist-test',
    });
    await client1.callTool('browser_navigate', { url: `${baseUrl}/page-b`, waitUntil: 'load' });
    await client1.callTool('browser_evaluate', {
      expression: `localStorage.setItem('persist_key', 'survived')`,
    });

    // Terminate MCP server #1 WITHOUT closing the managed browser
    client1.close();
    client1 = null;
    await sleep(300);

    // Start fresh MCP server #2 pointing at the same dataDir -> must auto-reconnect via session.json
    client2 = new McpTestClient(tmpDataDir);
    await client2.request('initialize', { protocolVersion: '2025-03-26' });

    const st = await client2.callTool('browser_status');
    assert.equal(st.parsed.connected, true, 'Second MCP server must auto-reconnect to surviving managed browser');

    const val = await client2.callTool('browser_evaluate', {
      expression: `localStorage.getItem('persist_key')`,
    });
    assert.equal(val.parsed.value, 'survived');

  } finally {
    const current = client2 ?? client1;
    try {
      await current?.callTool('browser_close', { closeBrowser: true });
    } finally {
      current?.close();
      server.close();
      await safeRmDir(tmpDataDir);
    }
  }
});

test('E2E Advanced 3: hardened DOM edge cases, scrolled clip, >720KB JPEG guard, manual dialog, history, import_state, emulation', { timeout: 90000 }, async () => {
  const { server, baseUrl } = await startAdvancedFixtureServer();
  const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-adv-dom-'));
  const client = new McpTestClient(tmpDataDir);

  try {
    await client.request('initialize', { protocolVersion: '2025-03-26' });
    await client.callTool('browser_launch', {
      browser: 'edge',
      mode: 'managed',
      headless: true,
      extraArgs: EDGE_TEST_ARGS,
      profileName: 'adv-dom',
    });

    const navA = await client.callTool('browser_navigate', {
      url: baseUrl,
      waitUntil: 'load',
      includeSnapshot: true,
    });

    // 1. Verify native <option> children are NOT emitted as separate refs, while [role="option"] IS emitted
    const snapLines = navA.parsed.snapshot.split('\n');
    const optionTagLines = snapLines.filter((l) => /<option[\s>]/.test(l));
    assert.equal(optionTagLines.length, 0, `Native <option> should not pollute refs: ${optionTagLines.join('; ')}`);
    assert.ok(snapLines.some((l) => l.includes('Custom ARIA Option')), 'Custom role="option" must still be captured');

    // 2. Verify contenteditable creates ONLY 1 root ref (not child <p>/<span>) and fills cleanly
    const richLines = snapLines.filter((l) => l.includes('Rich Editor') || l.includes('Initial') || l.includes('Child'));
    const richInteractiveLines = richLines.filter((l) => /^\s+\[e\d+\]/.test(l));
    assert.equal(richInteractiveLines.length, 1, `Expected 1 root contenteditable ref, got: ${richInteractiveLines.join('; ')}`);
    const richRef = richInteractiveLines[0].match(/\[(e\d+)\]/)[1];
    await client.callTool('browser_fill', { ref: richRef, value: 'Updated Rich Text' });
    const richVal = await client.callTool('browser_evaluate', {
      expression: `document.getElementById('rich-editor').innerText.trim()`,
    });
    assert.equal(richVal.parsed.value, 'Updated Rich Text');

    // 3. Verify Shadow DOM inside same-origin iframe has BOTH [shadow] and [iframe] flags and clicks via ref
    const nestedLine = snapLines.find((l) => l.includes('Nested Iframe Shadow Click'));
    assert.ok(nestedLine, 'Nested Shadow DOM inside iframe button must be discovered');
    assert.match(nestedLine, /\[shadow\]/);
    assert.match(nestedLine, /\[iframe\]/);
    const nestedRef = nestedLine.match(/\[(e\d+)\]/)[1];
    await client.callTool('browser_click', { ref: nestedRef });
    const nestedCount = await client.callTool('browser_evaluate', {
      expression: `document.getElementById('iframe-shadow-count').textContent`,
    });
    assert.equal(nestedCount.parsed.value, '1');

    // 4. browser_wait with >>> shadow-piercing selector, predicateJs, and networkIdle
    const waitShadow = await client.callTool('browser_wait', {
      selector: '#delayed-shadow-host >>> #late-shadow-btn',
      state: 'visible',
      timeoutMs: 5000,
    });
    assert.equal(waitShadow.parsed.waited, true);

    const waitPred = await client.callTool('browser_wait', {
      predicateJs: '() => window.__readyFlag === true',
      timeoutMs: 5000,
    });
    assert.equal(waitPred.parsed.waited, true);

    await client.callTool('browser_evaluate', { expression: `fetch('/slow-ping'); true` });
    const waitIdle = await client.callTool('browser_wait', { networkIdle: true, timeoutMs: 5000 });
    assert.equal(waitIdle.parsed.waited, true);

    // 5. High-entropy <canvas> PNG > 720KB triggers automatic inline JPEG compression guard
    const bigShot = await client.callTool('browser_screenshot', {
      selector: '#noise-canvas',
      format: 'png',
    });
    assert.ok(bigShot.parsed.bytes > 700_000, `Expected incompressible PNG > 700KB on disk, got ${bigShot.parsed.bytes}`);
    assert.equal(bigShot.parsed.compressedForInline, true, 'Expected inline JPEG fallback compression');
    assert.equal(bigShot.image.mimeType, 'image/jpeg');
    assert.ok(bigShot.image.data.length <= 720_000, `Inline JPEG base64 must stay <= 720KB, got ${bigShot.image.data.length}`);

    // 6. Scrolled-page element clip screenshot accuracy (at y ~ 1800px)
    const farShot = await client.callTool('browser_screenshot', {
      selector: '#far-card',
      format: 'png',
    });
    assert.equal(fs.existsSync(farShot.parsed.filePath), true);
    const pngBuf = fs.readFileSync(farShot.parsed.filePath);
    // Read PNG IHDR width/height (bytes 16..24 big-endian)
    assert.equal(pngBuf.subarray(1, 4).toString('ascii'), 'PNG');
    const clipW = pngBuf.readUInt32BE(16);
    const clipH = pngBuf.readUInt32BE(20);
    assert.ok(clipW >= 240 && clipW <= 280, `Expected clipped width ~264, got ${clipW}`);
    assert.ok(clipH >= 90 && clipH <= 130, `Expected clipped height ~114, got ${clipH}`);

    // 7. Manual dialog policy: non-blocking race + explicit handle_dialog
    await client.callTool('browser_session', { action: 'set_dialog_policy', dialogPolicy: 'manual' });
    const manualClick = await client.callTool('browser_click', { selector: '#manual-confirm-btn' });
    assert.ok(manualClick.parsed.dialogOpened, 'Manual dialog policy should return dialogOpened without hanging');
    assert.equal(manualClick.parsed.dialogOpened.type, 'confirm');

    await client.callTool('browser_session', { action: 'handle_dialog', accept: true });
    const manualRes = await client.callTool('browser_evaluate', {
      expression: `document.getElementById('manual-confirm-out').textContent`,
    });
    assert.equal(manualRes.parsed.value, 'manual:true');
    await client.callTool('browser_session', { action: 'set_dialog_policy', dialogPolicy: 'auto_dismiss' });

    // 8. History navigation (goto Page B -> back -> forward -> reload)
    await client.callTool('browser_navigate', { url: `${baseUrl}/page-b`, waitUntil: 'load' });
    const backRes = await client.callTool('browser_navigate', { action: 'back', waitUntil: 'load' });
    assert.equal(backRes.parsed.title, 'Advanced Page A');
    const fwdRes = await client.callTool('browser_navigate', { action: 'forward', waitUntil: 'load' });
    assert.equal(fwdRes.parsed.title, 'Advanced Page B');
    const reloadRes = await client.callTool('browser_navigate', { action: 'reload', ignoreCache: true });
    assert.equal(reloadRes.parsed.title, 'Advanced Page B');

    // 9. State export & import_state round-trip
    await client.callTool('browser_session', {
      action: 'set_cookie',
      cookie: { name: 'roundtrip_ck', value: 'v99', url: baseUrl },
    });
    await client.callTool('browser_session', {
      action: 'set_storage',
      storageType: 'local',
      entries: { rt_key: 'rt_val' },
    });
    const stateFile = path.join(tmpDataDir, 'rt-state.json');
    await client.callTool('browser_session', { action: 'export_state', statePath: stateFile });
    await client.callTool('browser_session', { action: 'clear_cookies' });
    await client.callTool('browser_session', {
      action: 'set_storage',
      storageType: 'local',
      entries: { rt_key: null },
    });
    const imported = await client.callTool('browser_session', { action: 'import_state', statePath: stateFile });
    assert.ok(imported.parsed.importedCookies >= 1);
    assert.ok(imported.parsed.importedStorageKeys >= 1);
    const ckAfter = await client.callTool('browser_session', { action: 'get_cookies' });
    assert.ok(ckAfter.parsed.cookies.some((c) => c.name === 'roundtrip_ck' && c.value === 'v99'));
    const lsAfter = await client.callTool('browser_session', { action: 'get_storage', storageType: 'local' });
    assert.equal(lsAfter.parsed.entries.rt_key, 'rt_val');

    // 10. Device, dark colorScheme, and timezone emulation
    await client.callTool('browser_diagnostics', {
      action: 'emulate',
      width: 390,
      height: 844,
      mobile: true,
      colorScheme: 'dark',
      timezoneId: 'Asia/Tokyo',
    });
    const emuCheck = await client.callTool('browser_evaluate', {
      expression: `({
        width: window.innerWidth,
        dark: window.matchMedia('(prefers-color-scheme: dark)').matches,
        tz: Intl.DateTimeFormat().resolvedOptions().timeZone
      })`,
    });
    assert.deepEqual(emuCheck.parsed.value, { width: 390, dark: true, tz: 'Asia/Tokyo' });

  } finally {
    try {
      await client.callTool('browser_close', { closeBrowser: true });
    } finally {
      client.close();
      server.close();
      await safeRmDir(tmpDataDir);
    }
  }
});

test('E2E Advanced 4: ARIA state snapshots, semantic role+text targeting, and anyText multi-outcome wait', { timeout: 60000 }, async () => {
  const ariaHtml = `<!doctype html>
<html>
<head><meta charset="utf-8" /><title>ARIA & Multi-Wait Fixture</title></head>
<body>
  <div id="decoy-label">Deploy</div>
  <button id="deploy-btn">Deploy</button>
  <span id="deploy-clicks">0</span>

  <button id="agent-toggle" aria-pressed="true" aria-expanded="false">Flow Agent</button>
  <div role="switch" id="custom-switch" aria-checked="true" tabindex="0">Auto Mode</div>
  <div role="tablist">
    <div role="tab" id="tab-a" aria-selected="true" tabindex="0">Overview</div>
    <div role="tab" id="tab-b" aria-selected="false" tabindex="0">Templates</div>
  </div>

  <button id="start-job">Start Async Job</button>
  <div id="job-status">idle</div>

  <script>
    let deploys = 0;
    document.getElementById('deploy-btn').addEventListener('click', () => {
      deploys++;
      document.getElementById('deploy-clicks').textContent = String(deploys);
    });
    const toggle = document.getElementById('agent-toggle');
    toggle.addEventListener('click', () => {
      const next = toggle.getAttribute('aria-pressed') === 'true' ? 'false' : 'true';
      toggle.setAttribute('aria-pressed', next);
      toggle.setAttribute('aria-expanded', next === 'true' ? 'false' : 'true');
    });
    const sw = document.getElementById('custom-switch');
    sw.addEventListener('click', () => {
      sw.setAttribute('aria-checked', sw.getAttribute('aria-checked') === 'true' ? 'false' : 'true');
    });
    const tabA = document.getElementById('tab-a');
    const tabB = document.getElementById('tab-b');
    tabB.addEventListener('click', () => {
      tabA.setAttribute('aria-selected', 'false');
      tabB.setAttribute('aria-selected', 'true');
    });
    document.getElementById('start-job').addEventListener('click', () => {
      document.getElementById('job-status').textContent = 'running';
      setTimeout(() => {
        document.getElementById('job-status').textContent = 'Render Ready';
      }, 250);
    });
  </script>
</body>
</html>`;

  const srv = await new Promise((resolve) => {
    const s = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(ariaHtml);
    });
    s.listen(0, '127.0.0.1', () => resolve({ server: s, url: `http://127.0.0.1:${s.address().port}` }));
  });

  const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-aria-e2e-'));
  const client = new McpTestClient(tmpDataDir);
  try {
    await client.request('initialize', { protocolVersion: '2025-03-26' });
    await client.callTool('browser_launch', {
      browser: 'edge',
      mode: 'managed',
      headless: true,
      extraArgs: EDGE_TEST_ARGS,
      profileName: 'aria-e2e',
    });

    const nav = await client.callTool('browser_navigate', {
      url: srv.url,
      waitUntil: 'load',
      includeSnapshot: true,
    });
    const snap = nav.parsed.snapshot;
    assert.match(snap, /Flow Agent.*pressed=true.*expanded=false/);
    assert.match(snap, /Auto Mode.*checked=true/);
    assert.match(snap, /Overview.*selected=true/);
    assert.match(snap, /Templates.*selected=false/);

    // Semantic role+text targets <button>Deploy</button> even though <div>Deploy</div> precedes it
    await client.callTool('browser_click', { role: 'button', text: 'Deploy' });
    const deployClicks = await client.callTool('browser_evaluate', {
      expression: `document.getElementById('deploy-clicks').textContent`,
    });
    assert.equal(deployClicks.parsed.value, '1');

    // Toggle ARIA controls via semantic role+text and verify updated ARIA states in snapshot
    await client.callTool('browser_click', { role: 'button', text: 'Flow Agent' });
    await client.callTool('browser_click', { role: 'switch', text: 'Auto Mode' });
    await client.callTool('browser_click', { role: 'tab', text: 'Templates' });
    const afterSnap = await client.callTool('browser_snapshot', { mode: 'interactive' });
    assert.match(afterSnap.text, /Flow Agent.*pressed=false.*expanded=true/);
    assert.match(afterSnap.text, /Auto Mode.*checked=false/);
    assert.match(afterSnap.text, /Templates.*selected=true/);

    // Multi-outcome async wait via anyText
    await client.callTool('browser_click', { role: 'button', text: 'Start Async Job' });
    const waited = await client.callTool('browser_wait', {
      anyText: ['Generation Failed', 'Render Ready', 'Policy Blocked'],
      timeoutMs: 5000,
    });
    assert.equal(waited.parsed.waited, true);
    assert.equal(waited.parsed.condition, 'anyText');
    assert.equal(waited.parsed.matchedText, 'Render Ready');
    assert.equal(waited.parsed.matchedIndex, 1);
  } finally {
    try {
      await client.callTool('browser_close', { closeBrowser: true });
    } finally {
      client.close();
      srv.server.close();
      await safeRmDir(tmpDataDir);
    }
  }
});
