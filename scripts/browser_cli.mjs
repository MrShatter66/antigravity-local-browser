#!/usr/bin/env node
import { BrowserManager } from '../src/browser_manager.mjs';
import { TOOL_DEFINITIONS, dispatchTool } from '../src/tool_schemas.mjs';

const VERSION = '1.1.0';

function parseArgs(argv) {
  let dataDir = null;
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--data-dir=')) {
      dataDir = a.slice('--data-dir='.length);
    } else if (a === '--data-dir' && argv[i + 1]) {
      dataDir = argv[++i];
    } else {
      positional.push(a);
    }
  }
  return { dataDir, positional };
}

async function main() {
  const { dataDir, positional } = parseArgs(process.argv.slice(2));
  const cmd = positional[0] || 'doctor';

  if (cmd === '--version' || cmd === '-v' || cmd === 'version') {
    console.log(JSON.stringify({ name: 'antigravity-local-browser', version: VERSION, nodeVersion: process.version }, null, 2));
    return;
  }

  if (cmd === '--help' || cmd === '-h' || cmd === 'help') {
    console.log(
      [
        `antigravity-local-browser CLI v${VERSION}`,
        '',
        'Usage:',
        '  local-browser doctor [--data-dir <dir>]',
        '  local-browser status [--data-dir <dir>]',
        '  local-browser tools',
        '  local-browser call <toolName> [jsonArgs]',
        '  local-browser close [--browser]',
        '  local-browser --version',
      ].join('\n')
    );
    return;
  }

  const manager = new BrowserManager({ dataDir });

  try {
    if (cmd === 'doctor' || cmd === 'status') {
      const status = await manager.status();
      const report = {
        ok: Boolean(status.detectedBrowsers.edge.installed || status.detectedBrowsers.chrome.installed),
        nodeVersion: process.version,
        platform: process.platform,
        hasNativeWebSocket: typeof WebSocket === 'function',
        hasNativeFetch: typeof fetch === 'function',
        ...status,
      };
      console.log(JSON.stringify(report, null, 2));
      return;
    }

    if (cmd === 'tools') {
      console.log(
        JSON.stringify(
          TOOL_DEFINITIONS.map((t) => ({ name: t.name, nameLen: t.name.length, description: t.description })),
          null,
          2
        )
      );
      return;
    }

    if (cmd === 'call') {
      const toolName = positional[1];
      if (!toolName) {
        throw new Error('Usage: node scripts/browser_cli.mjs call <toolName> [jsonArgs]');
      }
      const rawJson = positional[2] ? positional.slice(2).join(' ') : '{}';
      const args = JSON.parse(rawJson);
      const res = await dispatchTool(manager, toolName, args);
      if (res && res.image) {
        res.image = { mimeType: res.image.mimeType, base64Length: res.image.data.length };
      }
      console.log(JSON.stringify(res, null, 2));
      return;
    }

    if (cmd === 'close') {
      const closeBrowser = positional.includes('--browser');
      const res = await manager.close({ closeBrowser });
      console.log(JSON.stringify(res, null, 2));
      return;
    }

    throw new Error(`Unknown command "${cmd}". Available commands: doctor, status, tools, call <tool> [json], close [--browser]`);
  } finally {
    manager.cdp.close();
  }
}

main().catch((err) => {
  console.error(JSON.stringify({ ok: false, error: err?.message || String(err) }, null, 2));
  process.exit(1);
});
