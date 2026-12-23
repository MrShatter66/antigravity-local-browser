import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { detectBrowsers, isTcpPortOpen, readDevToolsActivePort, resolveBrowserChoice } from '../src/browser_finder.mjs';
import { MODIFIER_BITS, parseKeyCombo, parseModifiersList, resolveSingleKey } from '../src/key_definitions.mjs';
import { TOOL_DEFINITIONS, formatMcpToolResult } from '../src/tool_schemas.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SERVER_PATH = path.resolve(__dirname, '../src/mcp_server.mjs');

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-unit-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  return dir;
}

test('TOOL_DEFINITIONS has 20 tools with <=23-char names and valid object schemas', () => {
  assert.equal(TOOL_DEFINITIONS.length, 20);
  const seen = new Set();
  for (const t of TOOL_DEFINITIONS) {
    assert.ok(!seen.has(t.name), `Duplicate tool name: ${t.name}`);
    seen.add(t.name);
    assert.ok(t.name.length <= 23, `Tool name exceeds 23 chars: ${t.name} (${t.name.length})`);
    assert.equal(`mcp_local-browser_cdp_${t.name}`.length <= 45, true);
    assert.equal(t.inputSchema.type, 'object');
    assert.equal(typeof t.description, 'string');
    assert.ok(t.description.length > 10);
  }
});

test('parseKeyCombo resolves single keys and modifier combinations', () => {
  const enter = parseKeyCombo('Enter');
  assert.equal(enter.key, 'Enter');
  assert.equal(enter.code, 'Enter');
  assert.equal(enter.windowsVirtualKeyCode, 13);
  assert.equal(enter.modifiers, 0);

  const ctrlA = parseKeyCombo('Control+a');
  assert.equal(ctrlA.modifiers, MODIFIER_BITS.control);
  assert.equal(ctrlA.code, 'KeyA');
  assert.equal(ctrlA.text, undefined);
  assert.equal(ctrlA.modifierKeys.length, 1);

  const shiftTab = parseKeyCombo('Shift+Tab');
  assert.equal(shiftTab.modifiers, MODIFIER_BITS.shift);
  assert.equal(shiftTab.key, 'Tab');

  const metaK = parseKeyCombo('Meta+k');
  assert.equal(metaK.modifiers, MODIFIER_BITS.meta);
  assert.equal(metaK.code, 'KeyK');
});

test('printable punctuation, space and plus map to CDP key fields', () => {
  for (const [key, code, vk] of [
    ['-', 'Minus', 189], ['=', 'Equal', 187], ['[', 'BracketLeft', 219], [']', 'BracketRight', 221],
    ['\\', 'Backslash', 220], [';', 'Semicolon', 186], ["'", 'Quote', 222], [',', 'Comma', 188],
    ['.', 'Period', 190], ['/', 'Slash', 191], ['`', 'Backquote', 192], [' ', 'Space', 32],
  ]) {
    assert.deepEqual(resolveSingleKey(key), {
      key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, text: key,
    }, key);
  }
  assert.deepEqual(resolveSingleKey('Space'), resolveSingleKey(' '));
  assert.equal(parseKeyCombo('Space').text, ' ');
  assert.deepEqual(parseKeyCombo('+'), {
    modifiers: 0, modifierKeys: [], key: '+', code: '', text: '+',
    windowsVirtualKeyCode: 43, nativeVirtualKeyCode: 43,
  });
});

test('parseKeyCombo preserves a literal space alone and after Shift', () => {
  for (const prefix of ['', 'Shift+']) {
    const combo = parseKeyCombo(prefix + ' ');
    assert.deepEqual(combo, parseKeyCombo(prefix + 'Space'));
    assert.equal(combo.key, ' ');
    assert.equal(combo.text, ' ');
    assert.equal(combo.code, 'Space');
    assert.equal(combo.windowsVirtualKeyCode, 32);
    assert.equal(combo.nativeVirtualKeyCode, 32);
    assert.equal(combo.modifiers, prefix ? MODIFIER_BITS.shift : 0);
    assert.deepEqual(combo.modifierKeys.map((key) => key.key), prefix ? ['Shift'] : []);
  }
});

test('F1 through F12 have consecutive virtual codes and no printable text', () => {
  for (let i = 1; i <= 12; i++) {
    const key = `F${i}`;
    assert.deepEqual(parseKeyCombo(key), {
      key, code: key, windowsVirtualKeyCode: 111 + i, nativeVirtualKeyCode: 111 + i,
      text: undefined, modifiers: 0, modifierKeys: [],
    });
  }
});

test('key modifiers accept aliases, ignore duplicates and distinguish shortcuts from text', () => {
  for (const [bit, aliases] of [[1, ['Alt']], [2, ['Ctrl', 'Control']], [4, ['Meta', 'Cmd', 'Command', 'Win', 'Super']], [8, ['Shift']]]) {
    for (const alias of aliases) assert.equal(parseModifiersList([alias]), bit, alias);
  }
  assert.equal(parseModifiersList([' Ctrl ', 'CTRL', 'Cmd', 'Win', 'Alt', 'Shift']), 15);
  const shifted = parseKeyCombo('Shift+a');
  assert.equal(shifted.key, 'A');
  assert.equal(shifted.text, 'A');
  assert.equal(shifted.code, 'KeyA');
  assert.equal(shifted.modifiers, 8);
  assert.equal(parseKeyCombo('Ctrl+Shift+a').text, undefined);
  assert.throws(() => parseKeyCombo('Unknown+a'), /Unknown modifier key "Unknown"/);
  assert.throws(() => parseKeyCombo(''), /non-empty string/);
  assert.throws(() => parseKeyCombo('Shift+  '), /Key name must not be empty/);
  assert.throws(() => resolveSingleKey(''), /Key name must not be empty/);
});

test('readDevToolsActivePort validates both lines and inclusive TCP port bounds', (t) => {
  const tmp = tempDir(t);
  const filePath = path.join(tmp, 'DevToolsActivePort');
  const wsPath = `/devtools/browser/${crypto.randomUUID()}`;
  assert.equal(readDevToolsActivePort(path.join(tmp, 'missing')), null);
  assert.equal(readDevToolsActivePort(tmp), null);
  for (const raw of ['', '  \r\n', '9222', '9222\nrelative', 'not-a-port\n/ws', '0\n/ws', '65536\n/ws', '70000\n/ws']) {
    fs.writeFileSync(filePath, raw);
    assert.equal(readDevToolsActivePort(tmp), null, JSON.stringify(raw));
  }
  for (const port of [1, 9222, 65535]) {
    fs.writeFileSync(filePath, `${port}\r\n${wsPath}\r\n`);
    assert.deepEqual(readDevToolsActivePort(tmp), {
      port, wsPath, filePath, wsEndpoint: `ws://127.0.0.1:${port}${wsPath}`,
    });
  }
});

test('isTcpPortOpen rejects invalid ports and reports a closed loopback port', async () => {
  for (const port of [0, 70000, 1.5]) assert.equal(await isTcpPortOpen(port), false);
  const server = createServer((socket) => socket.end());
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    assert.equal(await isTcpPortOpen(port), true);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
  assert.equal(await isTcpPortOpen(port), false);
});

test('resolveBrowserChoice infers a custom executable and rejects missing files and directories', async (t) => {
  const tmp = tempDir(t);
  for (const [name, browser] of [['msedge.exe', 'edge'], ['Chrome.exe', 'chrome']]) {
    const executablePath = path.join(tmp, name);
    fs.writeFileSync(executablePath, '');
    const choice = await resolveBrowserChoice('auto', executablePath);
    assert.equal(choice.browser, browser);
    assert.equal(choice.executablePath, executablePath);
  }
  for (const invalid of [tmp, path.join(tmp, 'missing.exe')]) {
    await assert.rejects(resolveBrowserChoice('auto', invalid), /Custom browser executable not found/);
  }
});

test('LOCAL_BROWSER_DEFAULT overrides auto selection but explicit choice takes precedence', async (t) => {
  const tmp = tempDir(t);
  const original = process.env;
  t.after(() => { process.env = original; });
  process.env = { ...original, LOCAL_BROWSER_DEFAULT: ' Chrome ' };
  // Simulate both installations even on hosts with only Edge installed.
  const statSync = fs.statSync;
  const names = ['msedge.exe', 'chrome.exe', 'Microsoft Edge', 'Google Chrome', 'microsoft-edge', 'google-chrome'];
  t.mock.method(fs, 'statSync', (file, ...args) => {
    if (names.includes(path.basename(file))) return { isFile: () => true };
    return statSync(file, ...args);
  });
  if (process.platform !== 'win32' && process.platform !== 'darwin') process.env.PATH = tmp;
  assert.equal((await resolveBrowserChoice()).browser, 'chrome');
  assert.equal((await resolveBrowserChoice('edge')).browser, 'edge');
  for (const pref of ['msedge', 'Edge', 'invalid']) {
    process.env.LOCAL_BROWSER_DEFAULT = pref;
    assert.equal((await resolveBrowserChoice('auto')).browser, 'edge');
  }
});

test('formatMcpToolResult compacts snapshots, separates images and preserves the original', () => {
  const image = { data: 'YWJj', mimeType: 'image/png' };
  const snapshot = Object.freeze({ text: '[e1] 按钮', elements: [{ ref: 'e1' }], title: '页面', count: 1, image });
  assert.deepEqual(formatMcpToolResult(snapshot), {
    content: [
      { type: 'text', text: '[e1] 按钮\n\n{"title":"页面","count":1}' },
      { type: 'image', ...image },
    ],
    isError: false,
  });
});

test('formatMcpToolResult pretty prints ordinary objects, omits incomplete images and handles primitives', () => {
  const plain = { text: 'hello', nested: { value: 0 } };
  for (const image of [undefined, { data: 'YWJj' }, { mimeType: 'image/png' }]) {
    assert.deepEqual(formatMcpToolResult({ ...plain, image }), {
      content: [{ type: 'text', text: JSON.stringify(plain, null, 2) }], isError: false,
    });
  }
  for (const [raw, text] of [[null, 'OK'], [undefined, 'OK'], [false, 'false'], [0, '0'], ['', ''], ['中文', '中文']]) {
    assert.deepEqual(formatMcpToolResult(raw), { content: [{ type: 'text', text }], isError: false });
  }
});

test('detectBrowsers returns structured edge and chrome entries', async () => {
  const detected = await detectBrowsers();
  assert.ok(detected.edge && typeof detected.edge.installed === 'boolean');
  assert.ok(detected.chrome && typeof detected.chrome.installed === 'boolean');
  assert.ok(detected.edge.installed || detected.chrome.installed, 'Expected at least Edge or Chrome installed on host');
});

for (const [entry, args] of [
  ['source', [SERVER_PATH]],
  ['standalone', [path.resolve(__dirname, '../releases/local-browser-cli.mjs'), '--mcp']],
]) {
  test(`MCP ${entry} replies to a short malformed first line before the next write`, async (t) => {
    const child = spawn(process.execPath, [...args, `--data-dir=${tempDir(t)}`], { timeout: 5000 });
    const exited = once(child, 'close');
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    try {
      // Keep stdin open. EOF or a second frame could otherwise mask a stalled parser.
      child.stdin.write('bad\n');
      const first = await lines.next();
      assert.equal(first.done, false, 'No parse error received for the four-byte first frame');
      const reply = JSON.parse(first.value);
      assert.equal(reply.jsonrpc, '2.0');
      assert.equal(reply.id, null);
      assert.equal(reply.error.code, -32700);
      assert.match(reply.error.message, /^Parse error:/);

      child.stdin.write('{"jsonrpc":"2.0","id":1,"method":"ping"}\n');
      const next = await lines.next();
      assert.equal(next.done, false, 'Server stopped responding after the parse error');
      assert.deepEqual(JSON.parse(next.value), { jsonrpc: '2.0', id: 1, result: {} });
    } finally {
      child.stdin.end();
      await exited;
    }
  });
}

test('MCP batch dispatch ignores notifications and recovers after malformed JSON and an unknown method', (t) => {
  const batch = [
    { jsonrpc: '2.0', id: 0, method: 'resources/list' },
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', id: 1, method: 'prompts/list' },
  ];
  const input = [
    JSON.stringify(batch),
    '{"bad":}',
    JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'missing/method' }),
    JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'ping' }),
  ].join('\r\n') + '\r\n';
  const stdout = execFileSync(process.execPath, [SERVER_PATH, `--data-dir=${tempDir(t)}`], {
    input, encoding: 'utf8', timeout: 5000,
  });
  const frames = stdout.trim().split('\n').map((line) => JSON.parse(line));
  if (!Array.isArray(frames[0])) {
    t.diagnostic('The MCP server emits separate response frames for items in a JSON-RPC batch.');
  }
  const messages = frames.flat();
  assert.equal(messages.length, 5);
  assert.ok(messages.every((msg) => msg.jsonrpc === '2.0'));
  const byId = new Map(messages.map((msg) => [msg.id, msg]));
  assert.deepEqual(byId.get(0).result, { resources: [] });
  assert.deepEqual(byId.get(1).result, { prompts: [] });
  assert.equal(byId.get(null).error.code, -32700);
  assert.match(byId.get(null).error.message, /^Parse error:/);
  assert.equal(byId.get(2).error.code, -32601);
  assert.match(byId.get(2).error.message, /missing\/method/);
  assert.deepEqual(byId.get(3).result, {});
});

for (const framing of ['newline', 'Content-Length']) {
  test(`MCP ${framing} reassembles UTF-8 split inside a character and preserves the next frame`, async (t) => {
    const frame = (msg) => {
      const body = JSON.stringify(msg);
      return Buffer.from(framing === 'newline' ? body + '\n' : `Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
    };
    const ping = (id) => frame({ jsonrpc: '2.0', id, method: 'ping' });
    const pong = (id) => frame({ jsonrpc: '2.0', id, result: {} });
    const id = '中文请求';
    const request = ping(id);
    const split = request.indexOf('中') + 1;
    assert.ok(split > 0);
    const child = spawn(process.execPath, [SERVER_PATH, `--data-dir=${tempDir(t)}`], { timeout: 5000 });
    const exited = once(child, 'close');
    const chunks = [];
    // Wait for the first reply before sending the continuation bytes. This
    // prevents the pipe from merging both writes while the server starts up.
    child.stdout.on('data', (chunk) => {
      chunks.push(chunk);
      if (chunks.length === 1) child.stdin.end(Buffer.concat([request.subarray(split), ping(2)]));
    });
    child.stdin.write(Buffer.concat([ping(1), request.subarray(0, split)]));
    const [code, signal] = await exited;
    assert.equal(code, 0, `Server terminated with ${signal}`);
    assert.deepEqual(Buffer.concat(chunks), Buffer.concat([pong(1), pong(id), pong(2)]));
  });
}

test('MCP stdio server handles newline-delimited JSON-RPC framing cleanly', async (t) => {
  const child = spawn(process.execPath, [SERVER_PATH, `--data-dir=${tempDir(t)}`], { stdio: ['pipe', 'pipe', 'pipe'] });
  const received = [];
  let buf = '';

  const waitCount = (n) =>
    new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`Timeout waiting for ${n} messages, got ${received.length}`)), 5000);
      const check = () => {
        if (received.length >= n) {
          clearTimeout(t);
          resolve();
        }
      };
      child.stdout.on('data', (chunk) => {
        buf += chunk.toString('utf8');
        const lines = buf.split('\n');
        buf = lines.pop() || '';
        for (const l of lines) {
          if (!l.trim()) continue;
          received.push(JSON.parse(l));
        }
        check();
      });
    });

  try {
    const p = waitCount(4);
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } }) + '\n');
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'ping', params: {} }) + '\n');
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/list', params: {} }) + '\n');
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'nonexistent_tool', arguments: {} } }) + '\n');
    await p;

    assert.equal(received[0].id, 1);
    assert.equal(received[0].result.protocolVersion, '2025-03-26');
    assert.equal(received[0].result.serverInfo.name, 'local-browser-cdp');
    assert.equal(received[1].id, 2);
    assert.deepEqual(received[1].result, {});
    assert.equal(received[2].id, 3);
    assert.equal(received[2].result.tools.length, 20);
    assert.equal(received[3].id, 4);
    assert.equal(received[3].result.isError, true);
  } finally {
    child.stdin.end();
    child.kill();
  }
});

test('MCP stdio server auto-detects Content-Length framing and replies in Content-Length', async (t) => {
  const child = spawn(process.execPath, [SERVER_PATH, `--data-dir=${tempDir(t)}`], { stdio: ['pipe', 'pipe', 'pipe'] });
  let raw = Buffer.alloc(0);

  const sendFramed = (obj) => {
    const body = JSON.stringify(obj);
    child.stdin.write(`Content-Length: ${Buffer.byteLength(body, 'utf8')}\r\n\r\n${body}`);
  };

  const readOne = () =>
    new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('Content-Length response timeout')), 5000);
      child.stdout.on('data', (chunk) => {
        raw = Buffer.concat([raw, chunk]);
        const idx = raw.indexOf('\r\n\r\n');
        if (idx !== -1) {
          const header = raw.subarray(0, idx).toString('ascii');
          const m = header.match(/Content-Length:\s*(\d+)/i);
          if (m) {
            const len = Number(m[1]);
            if (raw.length >= idx + 4 + len) {
              clearTimeout(t);
              const body = raw.subarray(idx + 4, idx + 4 + len).toString('utf8');
              resolve({ header, json: JSON.parse(body) });
            }
          }
        }
      });
    });

  try {
    const p = readOne();
    sendFramed({ jsonrpc: '2.0', id: 10, method: 'ping', params: {} });
    const res = await p;
    assert.match(res.header, /^Content-Length:\s*\d+$/i);
    assert.equal(res.json.id, 10);
    assert.deepEqual(res.json.result, {});
  } finally {
    child.stdin.end();
    child.kill();
  }
});

test('Release artifacts exist, match SHA256SUMS.txt, and standalone CLI/ZIP/TGZ work cleanly', async () => {
  const repoRoot = path.resolve(__dirname, '..');
  const releasesDir = path.join(repoRoot, 'releases');
  const sumsFile = path.join(releasesDir, 'SHA256SUMS.txt');
  assert.equal(fs.existsSync(sumsFile), true, 'releases/SHA256SUMS.txt must exist');

  const sumLines = fs.readFileSync(sumsFile, 'utf8').trim().split(/\r?\n/);
  assert.equal(sumLines.length, 4, 'Expected 4 artifacts listed in SHA256SUMS.txt');

  for (const line of sumLines) {
    const [expectedHash, fileName] = line.trim().split(/\s+/);
    const fullPath = path.join(releasesDir, fileName);
    assert.equal(fs.existsSync(fullPath), true, `Missing release file: ${fileName}`);
    const actualHash = crypto.createHash('sha256').update(fs.readFileSync(fullPath)).digest('hex');
    assert.equal(actualHash, expectedHash, `SHA-256 mismatch for ${fileName}`);
  }

  // 1. Standalone single-file CLI doctor & --mcp handshake
  const cliPath = path.join(releasesDir, 'local-browser-cli.mjs');
  const docOut = execFileSync(process.execPath, [cliPath, 'doctor'], { encoding: 'utf8', timeout: 10000 });
  const docJson = JSON.parse(docOut);
  assert.equal(docJson.ok, true);

  const mcpChild = spawn(process.execPath, [cliPath, '--mcp'], { stdio: ['pipe', 'pipe', 'pipe'] });
  try {
    const toolCount = await new Promise((resolve, reject) => {
      let buf = '';
      const timer = setTimeout(() => reject(new Error('Standalone --mcp timeout')), 5000);
      mcpChild.stdout.on('data', (chunk) => {
        buf += chunk.toString('utf8');
        for (const l of buf.split('\n')) {
          if (!l.trim()) continue;
          const m = JSON.parse(l);
          if (m.id === 1) {
            mcpChild.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }) + '\n');
          } else if (m.id === 2) {
            clearTimeout(timer);
            resolve(m.result.tools.length);
          }
        }
        buf = buf.slice(buf.lastIndexOf('\n') + 1);
      });
      mcpChild.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } }) + '\n');
    });
    assert.equal(toolCount, 20);
  } finally {
    mcpChild.stdin.end();
    mcpChild.kill();
  }

  // 2. Extract plugin ZIP and verify offline one-click install.mjs --verify --skip-refresh
  const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
  const tmpStage = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-zip-stage-'));
  const tmpTarget = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-zip-target-'));
  try {
    execFileSync('tar', ['-xf', path.join(releasesDir, `local-browser-plugin-v${pkg.version}.zip`), '-C', tmpStage], { timeout: 10000 });
    assert.equal(fs.existsSync(path.join(tmpStage, 'skills', 'local-browser-doctor', 'SKILL.md')), true);
    assert.equal(fs.existsSync(path.join(tmpStage, 'skills', 'local-browser', 'references', 'web-app-patterns.md')), true);
    const instOut = execFileSync(
      process.execPath,
      [path.join(tmpStage, 'install.mjs'), '--verify', '--skip-refresh', `--target=${tmpTarget}`],
      { encoding: 'utf8', timeout: 10000 }
    );
    const instJson = JSON.parse(instOut);
    assert.equal(instJson.ok, true);
    assert.equal(instJson.verification.toolCount ?? instJson.verification.mcpCheck.toolCount, 20);
  } finally {
    fs.rmSync(tmpStage, { recursive: true, force: true });
    fs.rmSync(tmpTarget, { recursive: true, force: true });
  }

  // 3. Verify npm .tgz tarball contents
  const tgzList = execFileSync('tar', ['-tzf', path.join(releasesDir, `${pkg.name}-${pkg.version}.tgz`)], {
    encoding: 'utf8',
    timeout: 10000,
  });
  assert.match(tgzList, /^package\/package\.json$/m);
  assert.match(tgzList, /^package\/plugin\.json$/m);
  assert.match(tgzList, /^package\/install\.mjs$/m);
  assert.match(tgzList, /^package\/skills\/local-browser-doctor\/SKILL\.md$/m);
  assert.match(tgzList, /^package\/skills\/local-browser\/references\/web-app-patterns\.md$/m);

  // All test entry points must ship in the source archive and run via npm test.
  const archiveName = `${pkg.name}-v${pkg.version}-src.tar.gz`;
  const entries = execFileSync('tar', ['-tzf', path.join(releasesDir, archiveName)], {
    encoding: 'utf8', timeout: 10000,
  }).split(/\r?\n/);
  for (const file of fs.readdirSync(__dirname).filter((name) => name.endsWith('.test.mjs'))) {
    assert.ok(entries.includes(`${pkg.name}-${pkg.version}/tests/${file}`), `Missing ${file} from source archive`);
    assert.ok(pkg.scripts.test.split(/\s+/).includes(`tests/${file}`), `Missing ${file} from test script`);
  }
});
