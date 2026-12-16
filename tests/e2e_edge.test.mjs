import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SERVER_PATH = path.resolve(__dirname, '../src/mcp_server.mjs');

// Nested renderer AppContainers cannot start in the restricted Windows test host.
// Only use this for headless, temporary profiles serving loopback fixtures.
const EDGE_TEST_ARGS = process.platform === 'win32' && process.env.CODEX_SANDBOX_NETWORK_DISABLED === '1'
  ? ['--disable-features=RendererAppContainer', '--disable-background-networking', '--disable-extensions']
  : [];

const TEST_HTML = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Antigravity Local Browser E2E</title>
  <style>
    body { font-family: sans-serif; padding: 20px; }
    #hover-menu { display: none; padding: 6px; background: #eef; }
    #hover-zone:hover #hover-menu { display: block; }
    #scroll-box { width: 320px; height: 100px; overflow: auto; border: 1px solid #888; }
    #scroll-inner { height: 600px; padding: 8px; }
    .drag-row { display: flex; gap: 30px; margin: 12px 0; }
    #drag-src { width: 80px; height: 40px; background: #38bdf8; cursor: grab; display: flex; align-items: center; justify-content: center; }
    #drag-dst { width: 120px; height: 50px; border: 2px dashed #64748b; display: flex; align-items: center; justify-content: center; }
  </style>
</head>
<body>
  <h1>Local Browser E2E Fixture</h1>
  <button id="main-btn">Main Click Me</button>
  <span id="main-count">0</span>

  <div style="margin-top:10px;">
    <label for="controlled-input">Username</label>
    <input id="controlled-input" type="text" placeholder="Enter username" />
    <span id="controlled-mirror"></span>
  </div>

  <div style="margin-top:10px;">
    <label for="country-select">Country</label>
    <select id="country-select">
      <option value="us">United States</option>
      <option value="cn">China</option>
      <option value="jp">Japan</option>
    </select>
    <span id="select-mirror">us</span>
  </div>

  <div id="hover-zone" style="margin-top:10px; padding:8px; border:1px solid #ccc; width:200px;">
    Hover Target
    <div id="hover-menu">Hover Revealed!</div>
  </div>

  <div id="scroll-box" style="margin-top:10px;">
    <div id="scroll-inner">Scrollable Content</div>
  </div>

  <div class="drag-row">
    <div id="drag-src" draggable="true">Drag Me</div>
    <div id="drag-dst">Drop Here</div>
  </div>
  <span id="drag-status">idle</span>

  <div style="margin-top:10px;">
    <input id="direct-file" type="file" style="display:none;" />
    <span id="direct-file-name">none</span>
    <button id="dynamic-upload-btn">Dynamic Upload</button>
    <span id="dynamic-file-name">none</span>
  </div>

  <div style="margin-top:10px;">
    <a id="download-link" href="/download/hello.txt" download="hello.txt">Download Hello</a>
  </div>

  <div style="margin-top:10px;">
    <button id="alert-btn">Trigger Alert</button>
    <button id="confirm-btn">Trigger Confirm</button>
    <button id="prompt-btn">Trigger Prompt</button>
    <span id="dialog-result">none</span>
  </div>

  <div style="margin-top:10px;">
    <button id="api-btn">Fetch API & Log Error</button>
    <span id="api-result">pending</span>
  </div>

  <div id="shadow-host" style="margin-top:10px;"></div>
  <span id="shadow-result">0</span>

  <iframe id="child-frame" src="/frame.html" style="width:300px;height:80px;border:1px solid #999;margin-top:10px;"></iframe>
  <span id="iframe-result">0</span>

  <script>
    let mainCount = 0;
    document.getElementById('main-btn').addEventListener('click', () => {
      mainCount++;
      document.getElementById('main-count').textContent = String(mainCount);
    });

    // React-like controlled input listener
    const inp = document.getElementById('controlled-input');
    inp.addEventListener('input', (e) => {
      document.getElementById('controlled-mirror').textContent = 'MIRROR:' + e.target.value;
    });
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        document.getElementById('controlled-mirror').textContent += '|ENTER';
      }
    });

    document.getElementById('country-select').addEventListener('change', (e) => {
      document.getElementById('select-mirror').textContent = e.target.value;
    });

    const dst = document.getElementById('drag-dst');
    dst.addEventListener('dragover', (e) => e.preventDefault());
    dst.addEventListener('drop', (e) => {
      e.preventDefault();
      document.getElementById('drag-status').textContent = 'dropped';
    });

    document.getElementById('direct-file').addEventListener('change', (e) => {
      const f = e.target.files && e.target.files[0];
      document.getElementById('direct-file-name').textContent = f ? f.name : 'none';
    });

    document.getElementById('dynamic-upload-btn').addEventListener('click', () => {
      const tmpInput = document.createElement('input');
      tmpInput.type = 'file';
      tmpInput.addEventListener('change', (e) => {
        const f = e.target.files && e.target.files[0];
        document.getElementById('dynamic-file-name').textContent = f ? f.name : 'none';
      });
      tmpInput.click();
    });

    document.getElementById('alert-btn').addEventListener('click', () => {
      window.alert('Hello Alert');
      document.getElementById('dialog-result').textContent = 'alert-done';
    });

    document.getElementById('confirm-btn').addEventListener('click', () => {
      const ok = window.confirm('Proceed?');
      document.getElementById('dialog-result').textContent = 'confirm:' + ok;
    });

    document.getElementById('prompt-btn').addEventListener('click', () => {
      const val = window.prompt('Your name?', 'default');
      document.getElementById('dialog-result').textContent = 'prompt:' + val;
    });

    document.getElementById('api-btn').addEventListener('click', async () => {
      console.error('E2E_TEST_CONSOLE_ERROR');
      const r = await fetch('/api/data');
      const j = await r.json();
      document.getElementById('api-result').textContent = j.message;
    });

    // Open Shadow DOM button
    const host = document.getElementById('shadow-host');
    const sr = host.attachShadow({ mode: 'open' });
    const sBtn = document.createElement('button');
    sBtn.id = 'shadow-btn';
    sBtn.textContent = 'Shadow Click Me';
    let sCount = 0;
    sBtn.addEventListener('click', () => {
      sCount++;
      document.getElementById('shadow-result').textContent = String(sCount);
    });
    sr.appendChild(sBtn);

    window.addEventListener('message', (ev) => {
      if (ev.data === 'iframe-clicked') {
        const el = document.getElementById('iframe-result');
        el.textContent = String(Number(el.textContent) + 1);
      }
    });
  </script>
</body>
</html>`;

const FRAME_HTML = `<!doctype html>
<html>
<body style="margin:8px;">
  <button id="iframe-btn">Iframe Click Me</button>
  <script>
    document.getElementById('iframe-btn').addEventListener('click', () => {
      window.parent.postMessage('iframe-clicked', '*');
    });
  </script>
</body>
</html>`;

function startFixtureServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      if (req.url === '/frame.html') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(FRAME_HTML);
        return;
      }
      if (req.url === '/api/data') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, message: 'api-hello-world' }));
        return;
      }
      if (req.url === '/download/hello.txt') {
        res.writeHead(200, {
          'Content-Type': 'text/plain; charset=utf-8',
          'Content-Disposition': 'attachment; filename="hello.txt"',
        });
        res.end('Antigravity Local Browser Download OK!');
        return;
      }
      if (req.url === '/second') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<html><head><title>Second Tab</title></head><body><h2>Tab Two</h2></body></html>');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(TEST_HTML);
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

class McpTestClient {
  constructor(dataDir) {
    this.child = spawn(process.execPath, [SERVER_PATH, `--data-dir=${dataDir}`], {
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

test('E2E: MCP stdio server drives real local Microsoft Edge across all capabilities', { timeout: 90000 }, async () => {
  const { server, baseUrl } = await startFixtureServer();
  const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-e2e-edge-'));
  const uploadSamplePath = path.join(tmpDataDir, 'sample-upload.txt');
  fs.writeFileSync(uploadSamplePath, 'hello-upload-content', 'utf8');

  const client = new McpTestClient(tmpDataDir);

  try {
    // 0. MCP handshake
    const init = await client.request('initialize', { protocolVersion: '2025-03-26' });
    assert.equal(init.serverInfo.name, 'local-browser-cdp');
    const listed = await client.request('tools/list', {});
    assert.equal(listed.tools.length, 20);

    // 1. Status & launch local Edge (headless for clean CI/automated run)
    const statusBefore = await client.callTool('browser_status');
    assert.equal(statusBefore.parsed.detectedBrowsers.edge.installed, true, 'Local Edge must be installed');

    const launched = await client.callTool('browser_launch', {
      browser: 'edge',
      mode: 'managed',
      headless: true,
      extraArgs: EDGE_TEST_ARGS,
      profileName: 'e2e',
    });
    assert.equal(launched.parsed.connected, true);
    assert.match(launched.parsed.connection.product, /Edg/i);

    // 2. Navigate with snapshot -> verify refs in main DOM, Shadow DOM, and same-origin iframe
    const nav = await client.callTool('browser_navigate', {
      url: baseUrl,
      waitUntil: 'load',
      includeSnapshot: true,
    });
    assert.equal(nav.parsed.title, 'Antigravity Local Browser E2E');
    assert.ok(nav.parsed.interactiveCount >= 8);
    assert.match(nav.parsed.snapshot, /Main Click Me/);
    assert.match(nav.parsed.snapshot, /Shadow Click Me.*\[shadow\]/);
    assert.match(nav.parsed.snapshot, /Iframe Click Me.*\[iframe\]/);

    // Extract refs for main, shadow, and iframe buttons from snapshot text
    const extractRef = (label) => {
      const line = nav.parsed.snapshot.split('\n').find((l) => l.includes(label));
      assert.ok(line, `Could not find "${label}" in snapshot`);
      const m = line.match(/\[(e\d+)\]/);
      assert.ok(m, `Could not extract ref from line: ${line}`);
      return m[1];
    };

    const mainBtnRef = extractRef('Main Click Me');
    const shadowBtnRef = extractRef('Shadow Click Me');
    const iframeBtnRef = extractRef('Iframe Click Me');
    const inputRef = extractRef('Enter username');
    const selectRef = extractRef('options=[');

    // 3. Click by ref on main button, Shadow DOM button, and iframe button
    await client.callTool('browser_click', { ref: mainBtnRef });
    await client.callTool('browser_click', { ref: shadowBtnRef });
    await client.callTool('browser_click', { ref: iframeBtnRef });
    const clickCheck = await client.callTool('browser_evaluate', {
      expression: `({
        main: document.getElementById('main-count').textContent,
        shadow: document.getElementById('shadow-result').textContent,
        iframe: document.getElementById('iframe-result').textContent
      })`,
    });
    assert.deepEqual(clickCheck.parsed.value, { main: '1', shadow: '1', iframe: '1' });

    // 4. Fill controlled input + pressKey Enter
    await client.callTool('browser_fill', { ref: inputRef, value: 'antigravity_user', pressEnter: true });
    const fillCheck = await client.callTool('browser_evaluate', {
      expression: `document.getElementById('controlled-mirror').textContent`,
    });
    assert.equal(fillCheck.parsed.value, 'MIRROR:antigravity_user|ENTER');

    // 5. Select dropdown option
    await client.callTool('browser_select', { ref: selectRef, labels: ['China'] });
    const selCheck = await client.callTool('browser_evaluate', {
      expression: `document.getElementById('select-mirror').textContent`,
    });
    assert.equal(selCheck.parsed.value, 'cn');

    // 6. Hover, scroll container, drag-and-drop
    await client.callTool('browser_hover', { selector: '#hover-zone' });
    const hoverDisplay = await client.callTool('browser_evaluate', {
      expression: `getComputedStyle(document.getElementById('hover-menu')).display`,
    });
    assert.equal(hoverDisplay.parsed.value, 'block');

    const scrolled = await client.callTool('browser_scroll', {
      selector: '#scroll-box',
      direction: 'down',
      amount: 250,
    });
    assert.ok(scrolled.parsed.scrollTop >= 200);

    await client.callTool('browser_drag', { fromSelector: '#drag-src', toSelector: '#drag-dst' });
    const dragCheck = await client.callTool('browser_evaluate', {
      expression: `document.getElementById('drag-status').textContent`,
    });
    assert.equal(dragCheck.parsed.value, 'dropped');

    // 7. JS dialogs (auto-dismiss alert without hanging + pre-arm confirm/prompt) + cookies/storage
    await client.callTool('browser_click', { selector: '#alert-btn' });
    let dlgVal = await client.callTool('browser_evaluate', {
      expression: `document.getElementById('dialog-result').textContent`,
    });
    assert.equal(dlgVal.parsed.value, 'alert-done');

    await client.callTool('browser_session', { action: 'arm_dialog', accept: true });
    await client.callTool('browser_click', { selector: '#confirm-btn' });
    dlgVal = await client.callTool('browser_evaluate', {
      expression: `document.getElementById('dialog-result').textContent`,
    });
    assert.equal(dlgVal.parsed.value, 'confirm:true');

    await client.callTool('browser_session', { action: 'arm_dialog', accept: true, promptText: 'EdgeMaster' });
    await client.callTool('browser_click', { selector: '#prompt-btn' });
    dlgVal = await client.callTool('browser_evaluate', {
      expression: `document.getElementById('dialog-result').textContent`,
    });
    assert.equal(dlgVal.parsed.value, 'prompt:EdgeMaster');

    await client.callTool('browser_session', {
      action: 'set_cookie',
      cookie: { name: 'agy_token', value: 'secret123', url: baseUrl },
    });
    const cookies = await client.callTool('browser_session', { action: 'get_cookies' });
    assert.ok(cookies.parsed.cookies.some((c) => c.name === 'agy_token' && c.value === 'secret123'));

    await client.callTool('browser_session', {
      action: 'set_storage',
      storageType: 'local',
      entries: { theme: 'dark', user: 'alice' },
    });
    const storage = await client.callTool('browser_session', { action: 'get_storage', storageType: 'local' });
    assert.equal(storage.parsed.entries.theme, 'dark');

    const stateFile = path.join(tmpDataDir, 'exported-state.json');
    await client.callTool('browser_session', { action: 'export_state', statePath: stateFile });
    assert.equal(fs.existsSync(stateFile), true);

    // 8. Direct file upload + dynamic file chooser upload + download
    await client.callTool('browser_upload_download', {
      action: 'upload',
      selector: '#direct-file',
      filePaths: [uploadSamplePath],
    });
    const directFileName = await client.callTool('browser_evaluate', {
      expression: `document.getElementById('direct-file-name').textContent`,
    });
    assert.equal(directFileName.parsed.value, 'sample-upload.txt');

    await client.callTool('browser_upload_download', {
      action: 'upload',
      triggerSelector: '#dynamic-upload-btn',
      filePaths: [uploadSamplePath],
    });
    const dynamicFileName = await client.callTool('browser_evaluate', {
      expression: `document.getElementById('dynamic-file-name').textContent`,
    });
    assert.equal(dynamicFileName.parsed.value, 'sample-upload.txt');

    const dlRes = await client.callTool('browser_upload_download', {
      action: 'wait_download',
      triggerSelector: '#download-link',
      timeoutMs: 15000,
    });
    assert.equal(dlRes.parsed.completed, true);
    assert.equal(fs.existsSync(dlRes.parsed.download.filePath), true);
    const dlContent = fs.readFileSync(dlRes.parsed.download.filePath, 'utf8');
    assert.equal(dlContent, 'Antigravity Local Browser Download OK!');

    // 9. Console error & Network request + response body diagnostics
    await client.callTool('browser_click', { selector: '#api-btn' });
    await client.callTool('browser_wait', { text: 'api-hello-world', timeoutMs: 5000 });

    const consoleDiag = await client.callTool('browser_diagnostics', { action: 'console', level: 'error' });
    assert.ok(consoleDiag.parsed.logs.some((l) => l.text.includes('E2E_TEST_CONSOLE_ERROR')));

    const netDiag = await client.callTool('browser_diagnostics', { action: 'network', urlContains: '/api/data' });
    assert.ok(netDiag.parsed.requests.length >= 1);
    const apiReqId = netDiag.parsed.requests[netDiag.parsed.requests.length - 1].requestId;
    const bodyDiag = await client.callTool('browser_diagnostics', { action: 'response_body', requestId: apiReqId });
    assert.match(bodyDiag.parsed.body, /api-hello-world/);

    // 10. Screenshot (viewport), annotated snapshot (Set-of-Marks), and PDF export
    const shot = await client.callTool('browser_screenshot', { format: 'png' });
    assert.equal(fs.existsSync(shot.parsed.filePath), true);
    assert.ok(shot.image && shot.image.data.length > 100);
    assert.ok(shot.image.data.length <= 750_000, 'Inline image must stay under 750KB');

    const som = await client.callTool('browser_snapshot', { annotateScreenshot: true });
    assert.ok(som.image && som.image.data.length > 100);
    const overlayGone = await client.callTool('browser_evaluate', {
      expression: `document.getElementById('__agy_som_overlay__') === null`,
    });
    assert.equal(overlayGone.parsed.value, true, 'Set-of-Marks overlay must be cleaned up');

    const pdf = await client.callTool('browser_screenshot', { asPdf: true });
    assert.equal(pdf.parsed.asPdf, true);
    assert.equal(fs.existsSync(pdf.parsed.filePath), true);
    assert.ok(pdf.parsed.bytes > 500);

    // 11. Multi-tab & batch run_steps
    const newTab = await client.callTool('browser_tabs', { action: 'new', url: `${baseUrl}/second` });
    assert.ok(newTab.parsed.tabs.length >= 2);
    await client.callTool('browser_tabs', { action: 'switch', match: 'Local Browser E2E' });

    const batch = await client.callTool('browser_run_steps', {
      steps: [
        { action: 'click', selector: '#main-btn' },
        { action: 'click', selector: '#main-btn' },
        { action: 'evaluate', expression: `document.getElementById('main-count').textContent` },
      ],
    });
    assert.equal(batch.parsed.completed, true);
    assert.equal(batch.parsed.results[2].result.value, '3');

    await client.callTool('browser_tabs', { action: 'close', match: 'Second Tab' });

  } finally {
    try {
      const closed = await client.callTool('browser_close', { closeBrowser: true });
      assert.equal(closed.parsed.closedBrowser, true);
    } finally {
      client.close();
      server.close();
      await fs.promises.rm(tmpDataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 150 });
    }
  }
});
