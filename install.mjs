#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { detectBrowsers } from './src/browser_finder.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const VERSION = '1.0.0';
const DEFAULT_TARGET = path.join(os.homedir(), '.gemini', 'config', 'plugins', 'local-browser');

const BUNDLE_ITEMS = [
  'plugin.json',
  'mcp_config.json',
  'package.json',
  'README.md',
  'LICENSE',
  'CHANGELOG.md',
  'assets',
  'rules',
  'skills',
  'src',
  'scripts',
];

function parseArgs(argv) {
  let verify = false;
  let uninstall = false;
  let skipRefresh = false;
  let showHelp = false;
  let showVersion = false;
  let target = DEFAULT_TARGET;

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--verify') verify = true;
    else if (a === '--uninstall') uninstall = true;
    else if (a === '--skip-refresh') skipRefresh = true;
    else if (a === '--help' || a === '-h') showHelp = true;
    else if (a === '--version' || a === '-v') showVersion = true;
    else if (a === '--target' && argv[i + 1]) target = path.resolve(argv[++i]);
    else if (a.startsWith('--target=')) target = path.resolve(a.slice('--target='.length));
  }
  return { verify, uninstall, skipRefresh, showHelp, showVersion, target };
}

function copyRecursive(src, dst) {
  const stat = fs.statSync(src);
  if (stat.isDirectory()) {
    fs.mkdirSync(dst, { recursive: true });
    for (const entry of fs.readdirSync(src)) {
      if (entry === '.git' || entry === 'node_modules' || entry === '__pycache__') continue;
      copyRecursive(path.join(src, entry), path.join(dst, entry));
    }
  } else {
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
  }
}

async function verifyMcpServer(serverScriptPath) {
  const startedAt = Date.now();
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [serverScriptPath], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdoutBuf = '';
    let stderrBuf = '';
    let initResp = null;
    let toolsResp = null;

    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        // ignore
      }
      reject(new Error(`MCP server verification timed out. stderr=${stderrBuf}`));
    }, 5000);

    child.stderr.on('data', (d) => {
      stderrBuf += d.toString('utf8');
    });

    child.stdout.on('data', (d) => {
      stdoutBuf += d.toString('utf8');
      const lines = stdoutBuf.split('\n');
      stdoutBuf = lines.pop() || '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        let msg;
        try {
          msg = JSON.parse(trimmed);
        } catch (err) {
          clearTimeout(timer);
          child.kill();
          reject(new Error(`Non-JSON line on MCP stdout: ${trimmed}`));
          return;
        }
        if (msg.id === 1) {
          initResp = msg;
          child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
          child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }) + '\n');
        } else if (msg.id === 2) {
          toolsResp = msg;
          clearTimeout(timer);
          child.stdin.end();
          const tools = toolsResp.result?.tools || [];
          resolve({
            elapsedMs: Date.now() - startedAt,
            protocolVersion: initResp?.result?.protocolVersion,
            serverInfo: initResp?.result?.serverInfo,
            toolCount: tools.length,
            toolNames: tools.map((t) => t.name),
          });
        }
      }
    });

    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });

    child.stdin.write(
      JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-03-26',
          capabilities: {},
          clientInfo: { name: 'install-verifier', version: '1.0.0' },
        },
      }) + '\n'
    );
  });
}

async function refreshAntigravityMcp() {
  const addr = process.env.ANTIGRAVITY_LS_ADDRESS;
  if (!addr) return { attempted: false, reason: 'ANTIGRAVITY_LS_ADDRESS not set' };

  const headers = { 'Content-Type': 'application/json' };
  if (process.env.ANTIGRAVITY_CSRF_TOKEN) {
    headers['x-codeium-csrf-token'] = process.env.ANTIGRAVITY_CSRF_TOKEN;
  }

  const results = [];
  for (const body of [{ serverName: 'local-browser_cdp' }, {}]) {
    try {
      const resp = await fetch(`http://${addr}/exa.language_server_pb.LanguageServerService/RefreshMcpServers`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(8000),
      });
      results.push({ request: body, status: resp.status, ok: resp.ok });
    } catch (err) {
      results.push({ request: body, ok: false, error: err.message });
    }
  }
  return { attempted: true, address: addr, results };
}

async function main() {
  const { verify, uninstall, skipRefresh, showHelp, showVersion, target } = parseArgs(process.argv.slice(2));

  if (showVersion) {
    console.log(`local-browser-install v${VERSION}`);
    return;
  }

  if (showHelp) {
    console.log(
      [
        `local-browser installer v${VERSION}`,
        '',
        'Usage:',
        '  node install.mjs [--verify] [--uninstall] [--target <dir>] [--skip-refresh]',
      ].join('\n')
    );
    return;
  }

  if (uninstall) {
    if (fs.existsSync(target)) {
      fs.rmSync(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      console.log(JSON.stringify({ ok: true, uninstalled: true, target }, null, 2));
    } else {
      console.log(JSON.stringify({ ok: true, uninstalled: false, note: 'Target directory does not exist', target }, null, 2));
    }
    return;
  }

  // Ensure target is clean of stale src/scripts before copying
  if (path.resolve(target) !== path.resolve(__dirname)) {
    fs.mkdirSync(target, { recursive: true });
    for (const item of BUNDLE_ITEMS) {
      const srcPath = path.join(__dirname, item);
      const dstPath = path.join(target, item);
      if (!fs.existsSync(srcPath)) {
        if (item === 'LICENSE' || item === 'CHANGELOG.md') continue;
        throw new Error(`Missing required plugin source item: ${srcPath}`);
      }
      if (fs.existsSync(dstPath)) {
        fs.rmSync(dstPath, { recursive: true, force: true });
      }
      copyRecursive(srcPath, dstPath);
    }
  }

  const report = {
    ok: true,
    installedTo: target,
    sourceDir: __dirname,
  };

  if (verify) {
    const pluginJson = JSON.parse(fs.readFileSync(path.join(target, 'plugin.json'), 'utf8'));
    const mcpJson = JSON.parse(fs.readFileSync(path.join(target, 'mcp_config.json'), 'utf8'));
    const mcpCheck = await verifyMcpServer(path.join(target, 'src', 'mcp_server.mjs'));
    const detected = await detectBrowsers();
    const isDefaultTarget = path.resolve(target) === path.resolve(DEFAULT_TARGET);
    const refresh =
      skipRefresh || !isDefaultTarget
        ? { attempted: false, reason: skipRefresh ? 'skipped via --skip-refresh' : 'non-default --target directory' }
        : await refreshAntigravityMcp();

    if (mcpCheck.toolCount !== 20) {
      throw new Error(`Expected 20 MCP tools, got ${mcpCheck.toolCount}`);
    }

    report.verification = {
      pluginName: pluginJson.name,
      pluginVersion: pluginJson.version,
      mcpServers: Object.keys(mcpJson.mcpServers || {}),
      mcpCheck,
      detectedBrowsers: detected,
      languageServerRefresh: refresh,
    };
  }

  console.log(JSON.stringify(report, null, 2));
}

main().catch((err) => {
  console.error(JSON.stringify({ ok: false, error: err?.message || String(err) }, null, 2));
  process.exit(1);
});
