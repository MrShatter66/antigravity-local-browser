#!/usr/bin/env node
/**
 * Pure Node.js standard-library deterministic packager for `antigravity-local-browser`.
 *
 * Generates all distributable artifacts under `releases/`:
 *   - local-browser-plugin-v<version>.zip      (offline Antigravity plugin + one-click installers)
 *   - local-browser-cli.mjs                    (single-file zero-dep CLI + `--mcp` stdio server)
 *   - antigravity-local-browser-<version>.tgz  (npm-installable package archive)
 *   - antigravity-local-browser-v<version>-src.tar.gz (clean anonymized source archive)
 *   - SHA256SUMS.txt                           (SHA-256 checksums for all artifacts)
 *
 * Also performs a byte-level desensitization scan on source files and generated archives.
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const RELEASES_DIR = path.join(REPO_ROOT, 'releases');

const PKG_JSON = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'));
const VERSION = PKG_JSON.version || '1.0.0';

const PLUGIN_BUNDLE_PATHS = [
  'plugin.json',
  'mcp_config.json',
  'package.json',
  'README.md',
  'LICENSE',
  'CHANGELOG.md',
  'install.mjs',
  'install.cmd',
  'install.sh',
  'assets/logo.svg',
  'rules/AGENTS.md',
  'skills/local-browser/SKILL.md',
  'skills/local-browser/references/web-app-patterns.md',
  'skills/local-browser-doctor/SKILL.md',
  'src/browser_finder.mjs',
  'src/key_definitions.mjs',
  'src/cdp_client.mjs',
  'src/dom_injected.mjs',
  'src/browser_manager.mjs',
  'src/tool_schemas.mjs',
  'src/mcp_server.mjs',
  'scripts/browser_cli.mjs',
];

const SRC_EXTRA_PATHS = [
  '.gitignore',
  'scripts/build_packages.mjs',
  'tests/unit.test.mjs',
  'tests/cdp_client.test.mjs',
  'tests/e2e_edge.test.mjs',
  'tests/e2e_advanced.test.mjs',
];

const FORBIDDEN_PATTERNS = [
  'Admin' + 'istrator',
  'A_control_' + 'devEdge',
  'nvm' + '4w',
  '9f08' + 'ac3d',
  'C:\\' + 'Users\\',
  'G:\\' + '\\',
  'h:\\' + 'A_control_C',
];

// Deterministic CRC-32 table for PKZIP
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function sha256Hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

/**
 * Deterministic PKZIP writer (2026-01-01 00:00:00 DOS time, UTF-8 names, zero host metadata).
 */
function buildZipBuffer(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  // Fixed DOS date/time: 2026-01-01 00:00:00
  const dosTime = 0x0000;
  const dosDate = ((2026 - 1980) << 9) | (1 << 5) | 1;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name.replace(/\\/g, '/'), 'utf8');
    const dataBuf = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data);
    const compressed = zlib.deflateRawSync(dataBuf, { level: 9 });
    const crc = crc32(dataBuf);
    const mode = entry.executable ? 0o100755 : 0o100644;

    // Local File Header (30 bytes + name)
    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4); // version needed
    lfh.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    lfh.writeUInt16LE(8, 8); // deflate
    lfh.writeUInt16LE(dosTime, 10);
    lfh.writeUInt16LE(dosDate, 12);
    lfh.writeUInt32LE(crc, 14);
    lfh.writeUInt32LE(compressed.length, 18);
    lfh.writeUInt32LE(dataBuf.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28);

    localParts.push(lfh, nameBuf, compressed);

    // Central Directory Header (46 bytes + name)
    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE((3 << 8) | 20, 4); // Unix + v2.0
    cdh.writeUInt16LE(20, 6);
    cdh.writeUInt16LE(0x0800, 8);
    cdh.writeUInt16LE(8, 10);
    cdh.writeUInt16LE(dosTime, 12);
    cdh.writeUInt16LE(dosDate, 14);
    cdh.writeUInt32LE(crc, 16);
    cdh.writeUInt32LE(compressed.length, 20);
    cdh.writeUInt32LE(dataBuf.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt16LE(0, 30);
    cdh.writeUInt16LE(0, 32);
    cdh.writeUInt16LE(0, 34);
    cdh.writeUInt16LE(0, 36);
    cdh.writeUInt32LE((mode << 16) >>> 0, 38);
    cdh.writeUInt32LE(offset, 42);

    centralParts.push(cdh, nameBuf);
    offset += lfh.length + nameBuf.length + compressed.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralBuf, eocd]);
}

function writeOctalField(buf, offset, length, value) {
  const oct = Math.max(0, Number(value) || 0).toString(8);
  const padded = oct.padStart(length - 1, '0').slice(-(length - 1));
  buf.write(padded, offset, length - 1, 'ascii');
  buf[offset + length - 1] = 0;
}

/**
 * Deterministic POSIX USTAR .tar.gz writer with anonymized uid=0, gid=0, uname="", gname="".
 */
function buildTarGzBuffer(entries) {
  const blocks = [];
  const fixedMtime = 1767225600; // 2026-01-01T00:00:00Z

  for (const entry of entries) {
    const fullName = entry.name.replace(/\\/g, '/');
    const dataBuf = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data);
    let namePart = fullName;
    let prefixPart = '';

    if (Buffer.byteLength(fullName, 'utf8') > 100) {
      const slashIdx = fullName.lastIndexOf('/');
      if (slashIdx > 0) {
        prefixPart = fullName.slice(0, slashIdx);
        namePart = fullName.slice(slashIdx + 1);
      }
      if (Buffer.byteLength(namePart, 'utf8') > 100 || Buffer.byteLength(prefixPart, 'utf8') > 155) {
        throw new Error(`Tar path too long for USTAR: ${fullName}`);
      }
    }

    const header = Buffer.alloc(512, 0);
    header.write(namePart, 0, 100, 'utf8');
    writeOctalField(header, 100, 8, entry.executable ? 0o755 : 0o644);
    writeOctalField(header, 108, 8, 0); // uid = 0
    writeOctalField(header, 116, 8, 0); // gid = 0
    writeOctalField(header, 124, 12, dataBuf.length);
    writeOctalField(header, 136, 12, fixedMtime);
    header.fill(0x20, 148, 156); // checksum placeholder spaces
    header[156] = 0x30; // '0' regular file
    header.write('ustar\0', 257, 6, 'ascii');
    header.write('00', 263, 2, 'ascii');
    // uname (265..297) and gname (297..329) remain zeroed ("")
    if (prefixPart) {
      header.write(prefixPart, 345, 155, 'utf8');
    }

    let checksum = 0;
    for (let i = 0; i < 512; i++) checksum += header[i];
    const chkStr = checksum.toString(8).padStart(6, '0');
    header.write(chkStr, 148, 6, 'ascii');
    header[154] = 0;
    header[155] = 0x20;

    blocks.push(header);
    if (dataBuf.length > 0) {
      blocks.push(dataBuf);
      const pad = (512 - (dataBuf.length % 512)) % 512;
      if (pad > 0) blocks.push(Buffer.alloc(pad, 0));
    }
  }

  // Two 512-byte zero EOF blocks
  blocks.push(Buffer.alloc(1024, 0));
  const tarBuf = Buffer.concat(blocks);
  return zlib.gzipSync(tarBuf, { level: 9 });
}

function stripModuleBoilerplate(source) {
  let out = source.replace(/^#![^\r\n]*\r?\n/, '');
  // Remove all import statements (multi-line or single-line)
  out = out.replace(/^\s*import\s+[\s\S]*?from\s+['"][^'"]+['"];?\s*$/gm, '');
  // Strip leading `export ` keyword from declarations
  out = out.replace(/^export\s+(async\s+function|function|class|const|let|var)\s+/gm, '$1 ');
  return out.trim();
}

function buildStandaloneBundle() {
  const orderedModules = [
    'src/browser_finder.mjs',
    'src/key_definitions.mjs',
    'src/cdp_client.mjs',
    'src/dom_injected.mjs',
    'src/browser_manager.mjs',
    'src/tool_schemas.mjs',
  ];

  const parts = [
    '#!/usr/bin/env node',
    `// antigravity-local-browser v${VERSION} — Standalone zero-dependency CLI & MCP stdio server`,
    'if (process.argv.includes("--mcp")) {',
    '  console.log = (...args) => console.error(...args);',
    '}',
    "import fs from 'node:fs';",
    "import os from 'node:os';",
    "import path from 'node:path';",
    "import net from 'node:net';",
    "import { execFileSync, spawn } from 'node:child_process';",
    '',
  ];

  for (const rel of orderedModules) {
    const raw = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
    parts.push(`// ===== ${rel} =====`);
    parts.push(stripModuleBoilerplate(raw));
    parts.push('');
  }

  // Append unified MCP + CLI runtime
  parts.push(`// ===== Unified MCP / CLI Entrypoint =====
const BUNDLE_VERSION = ${JSON.stringify(VERSION)};
const SUPPORTED_PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const SERVER_INSTRUCTIONS = \`Controls the user's local Microsoft Edge or Google Chrome browser via native Chrome DevTools Protocol (CDP) with full feature parity to Antigravity's built-in browser.\`;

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
      process.stdout.write(\`Content-Length: \${Buffer.byteLength(json, 'utf8')}\\r\\n\\r\\n\${json}\`);
    } else {
      process.stdout.write(\`\${json}\\n\`);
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
          this.sendResult(id, { content: [{ type: 'text', text: \`Error in \${toolName}: \${err?.message || String(err)}\` }], isError: true });
        }
        return;
      }
      if (method === 'resources/list') { this.sendResult(id, { resources: [] }); return; }
      if (method === 'prompts/list') { this.sendResult(id, { prompts: [] }); return; }
      this.sendError(id, -32601, \`Method not found: \${method}\`);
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
        const sepIdx = this.buffer.indexOf('\\r\\n\\r\\n');
        const altIdx = sepIdx === -1 ? this.buffer.indexOf('\\n\\n') : -1;
        const headerEnd = sepIdx !== -1 ? sepIdx : altIdx;
        const sepLen = sepIdx !== -1 ? 4 : 2;
        if (headerEnd === -1) return;
        const match = this.buffer.subarray(0, headerEnd).toString('ascii').match(/Content-Length:\\s*(\\d+)/i);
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
      this.sendError(null, -32700, \`Parse error: \${err.message}\`);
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
      \`local-browser-cli v\${BUNDLE_VERSION} (standalone zero-dep bundle)\`,
      '',
      'Usage:',
      '  node local-browser-cli.mjs doctor [--data-dir <dir>]',
      '  node local-browser-cli.mjs status [--data-dir <dir>]',
      '  node local-browser-cli.mjs tools',
      '  node local-browser-cli.mjs call <toolName> [jsonArgs]',
      '  node local-browser-cli.mjs close [--browser]',
      '  node local-browser-cli.mjs --mcp [--data-dir <dir>]',
    ].join('\\n'));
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
    throw new Error(\`Unknown command "\${cmd}". Use --help for usage.\`);
  } finally {
    manager.cdp.close();
  }
}

runMain().catch((err) => {
  console.error(JSON.stringify({ ok: false, error: err?.message || String(err) }, null, 2));
  process.exit(1);
});
`);

  return Buffer.from(parts.join('\n'), 'utf8');
}

function readEntries(relPaths, prefix = '') {
  return relPaths.map((rel) => {
    const abs = path.join(REPO_ROOT, rel);
    if (!fs.existsSync(abs)) {
      throw new Error(`Missing required file for packaging: ${rel}`);
    }
    const data = fs.readFileSync(abs);
    const executable = rel.endsWith('.sh') || rel === 'install.mjs' || rel === 'scripts/browser_cli.mjs' || rel === 'src/mcp_server.mjs';
    return {
      name: prefix ? `${prefix}/${rel}` : rel,
      rel,
      data,
      executable,
    };
  });
}

function scanDesensitization(items) {
  const hits = [];
  for (const item of items) {
    // Skip scanning build_packages.mjs itself where FORBIDDEN_PATTERNS constants are declared
    if (item.rel === 'scripts/build_packages.mjs') continue;
    const text = item.data.toString('utf8');
    for (const pat of FORBIDDEN_PATTERNS) {
      if (text.includes(pat)) {
        hits.push({ file: item.name, pattern: pat });
      }
    }
  }
  return hits;
}

function main() {
  fs.mkdirSync(RELEASES_DIR, { recursive: true });

  // Prune stale versioned artifacts
  for (const existing of fs.readdirSync(RELEASES_DIR)) {
    if (
      /^local-browser-plugin-v.*\.zip$/.test(existing) ||
      /^antigravity-local-browser-.*\.tgz$/.test(existing) ||
      /^antigravity-local-browser-v.*-src\.tar\.gz$/.test(existing) ||
      existing === 'local-browser-cli.mjs' ||
      existing === 'SHA256SUMS.txt'
    ) {
      fs.unlinkSync(path.join(RELEASES_DIR, existing));
    }
  }

  const pluginEntries = readEntries(PLUGIN_BUNDLE_PATHS);
  const npmEntries = readEntries(PLUGIN_BUNDLE_PATHS, 'package');
  const srcEntries = readEntries([...PLUGIN_BUNDLE_PATHS, ...SRC_EXTRA_PATHS], `antigravity-local-browser-${VERSION}`);
  const cliBundleBuf = buildStandaloneBundle();

  // Desensitization audit on all source files + generated single-file CLI bundle
  const hits = scanDesensitization([
    ...srcEntries,
    { name: 'releases/local-browser-cli.mjs', rel: 'releases/local-browser-cli.mjs', data: cliBundleBuf },
  ]);
  if (hits.length > 0) {
    throw new Error(`Desensitization check FAILED! Found sensitive tokens: ${JSON.stringify(hits)}`);
  }

  const pluginZipPath = path.join(RELEASES_DIR, `local-browser-plugin-v${VERSION}.zip`);
  const cliBundlePath = path.join(RELEASES_DIR, 'local-browser-cli.mjs');
  const npmTgzPath = path.join(RELEASES_DIR, `antigravity-local-browser-${VERSION}.tgz`);
  const srcTarGzPath = path.join(RELEASES_DIR, `antigravity-local-browser-v${VERSION}-src.tar.gz`);
  const checksumsPath = path.join(RELEASES_DIR, 'SHA256SUMS.txt');

  fs.writeFileSync(pluginZipPath, buildZipBuffer(pluginEntries));
  fs.writeFileSync(cliBundlePath, cliBundleBuf);
  fs.writeFileSync(npmTgzPath, buildTarGzBuffer(npmEntries));
  fs.writeFileSync(srcTarGzPath, buildTarGzBuffer(srcEntries));

  // Verify decompressed tar buffers contain zero host usernames/paths
  for (const gzPath of [npmTgzPath, srcTarGzPath]) {
    const rawTar = zlib.gunzipSync(fs.readFileSync(gzPath)).toString('latin1');
    for (const pat of FORBIDDEN_PATTERNS.slice(0, 4)) {
      if (rawTar.includes(pat)) {
        throw new Error(`Desensitization check FAILED inside ${path.basename(gzPath)} for "${pat}"`);
      }
    }
  }

  const artifacts = [pluginZipPath, cliBundlePath, npmTgzPath, srcTarGzPath].sort((a, b) =>
    path.basename(a).localeCompare(path.basename(b))
  );

  const lines = [];
  const summary = {};
  for (const artPath of artifacts) {
    const buf = fs.readFileSync(artPath);
    const digest = sha256Hex(buf);
    const name = path.basename(artPath);
    lines.push(`${digest}  ${name}`);
    summary[name] = { bytes: buf.length, sha256: digest };
  }
  fs.writeFileSync(checksumsPath, lines.join('\n') + '\n', 'utf8');

  console.log(
    JSON.stringify(
      {
        ok: true,
        version: VERSION,
        desensitized: true,
        artifacts: summary,
      },
      null,
      2
    )
  );
}

main();
