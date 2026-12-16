#!/usr/bin/env node
// CRITICAL: stdout is strictly reserved for MCP JSON-RPC 2.0 messages.
console.log = (...args) => console.error(...args);

import { BrowserManager } from './browser_manager.mjs';
import { TOOL_DEFINITIONS, dispatchTool, formatMcpToolResult } from './tool_schemas.mjs';

const SUPPORTED_PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];

const SERVER_INSTRUCTIONS = `Controls the user's local Microsoft Edge or Google Chrome browser via native Chrome DevTools Protocol (CDP) with full feature parity to Antigravity's built-in browser.
- Call browser_navigate (auto-launches local Edge/Chrome in persistent managed mode if not connected) with includeSnapshot: true to immediately inspect interactive elements [e1], [e2], ...
- Use browser_snapshot (with optional annotateScreenshot: true for Set-of-Marks visual grounding) and then browser_click / browser_fill / browser_select / browser_press_key using ref IDs ("e5") or CSS/shadow/text selectors.
- Use mode: "attach" in browser_launch to connect to an already-running personal Edge/Chrome (supports both /json/version and Edge/Chrome 144+ DevToolsActivePort).
- Use browser_run_steps for fast multi-step or bulk repetitive UI operations, browser_diagnostics for console/network/emulation, and browser_session for JS dialogs/cookies/storage.`;

function parseCliArgs(argv) {
  let dataDir = null;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith('--data-dir=')) {
      dataDir = arg.slice('--data-dir='.length);
    } else if (arg === '--data-dir' && argv[i + 1]) {
      dataDir = argv[++i];
    }
  }
  return { dataDir };
}

class StdioMcpServer {
  constructor(manager) {
    this.manager = manager;
    this.framing = 'newline'; // 'newline' | 'content-length'
    this.framingDetected = false;
    this.buffer = Buffer.alloc(0);
  }

  sendMessage(msg) {
    const json = JSON.stringify(msg);
    if (this.framing === 'content-length') {
      const bytes = Buffer.byteLength(json, 'utf8');
      process.stdout.write(`Content-Length: ${bytes}\r\n\r\n${json}`);
    } else {
      process.stdout.write(`${json}\n`);
    }
  }

  sendResult(id, result) {
    this.sendMessage({ jsonrpc: '2.0', id, result });
  }

  sendError(id, code, message, data = undefined) {
    const error = { code, message, ...(data !== undefined ? { data } : {}) };
    this.sendMessage({ jsonrpc: '2.0', id, error });
  }

  async handleRequest(msg) {
    if (!msg || typeof msg !== 'object') return;
    const { id, method, params = {} } = msg;

    // Notifications (no id)
    if (id === undefined || id === null) {
      return;
    }

    try {
      if (method === 'initialize') {
        const clientVer = params?.protocolVersion;
        const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.includes(clientVer)
          ? clientVer
          : '2025-03-26';
        this.sendResult(id, {
          protocolVersion,
          capabilities: {
            tools: { listChanged: false },
          },
          serverInfo: {
            name: 'local-browser-cdp',
            version: '1.0.0',
          },
          instructions: SERVER_INSTRUCTIONS,
        });
        return;
      }

      if (method === 'ping') {
        this.sendResult(id, {});
        return;
      }

      if (method === 'tools/list') {
        this.sendResult(id, { tools: TOOL_DEFINITIONS });
        return;
      }

      if (method === 'tools/call') {
        const toolName = params?.name;
        const toolArgs = params?.arguments || {};
        try {
          const raw = await dispatchTool(this.manager, toolName, toolArgs);
          this.sendResult(id, formatMcpToolResult(raw));
        } catch (err) {
          this.sendResult(id, {
            content: [{ type: 'text', text: `Error in ${toolName}: ${err?.message || String(err)}` }],
            isError: true,
          });
        }
        return;
      }

      if (method === 'resources/list') {
        this.sendResult(id, { resources: [] });
        return;
      }

      if (method === 'prompts/list') {
        this.sendResult(id, { prompts: [] });
        return;
      }

      this.sendError(id, -32601, `Method not found: ${method}`);
    } catch (err) {
      this.sendError(id, -32603, err?.message || 'Internal server error');
    }
  }

  _processBuffer() {
    while (this.buffer.length > 0) {
      // Skip leading CR/LF whitespace in newline mode or before framing detection
      if (!this.framingDetected) {
        let start = 0;
        while (start < this.buffer.length && (this.buffer[start] === 0x0a || this.buffer[start] === 0x0d || this.buffer[start] === 0x20 || this.buffer[start] === 0x09)) {
          start++;
        }
        if (start > 0) this.buffer = this.buffer.subarray(start);
        if (this.buffer.length === 0) return;

        const prefix = this.buffer.subarray(0, Math.min(24, this.buffer.length)).toString('ascii');
        if (/^Content-Length:/i.test(prefix)) {
          this.framing = 'content-length';
          this.framingDetected = true;
        } else if (prefix.startsWith('{') || prefix.startsWith('[')) {
          this.framing = 'newline';
          this.framingDetected = true;
        } else if (this.buffer.length < 16 && this.buffer.indexOf(0x0a) === -1) {
          return; // wait for more bytes unless a complete line already arrived
        } else {
          this.framing = 'newline';
          this.framingDetected = true;
        }
      }

      if (this.framing === 'content-length') {
        const sepIdx = this.buffer.indexOf('\r\n\r\n');
        const altSepIdx = sepIdx === -1 ? this.buffer.indexOf('\n\n') : -1;
        const headerEnd = sepIdx !== -1 ? sepIdx : altSepIdx;
        const sepLen = sepIdx !== -1 ? 4 : 2;
        if (headerEnd === -1) return;

        const headerText = this.buffer.subarray(0, headerEnd).toString('ascii');
        const match = headerText.match(/Content-Length:\s*(\d+)/i);
        if (!match) {
          this.buffer = this.buffer.subarray(headerEnd + sepLen);
          continue;
        }
        const contentLength = Number.parseInt(match[1], 10);
        const totalNeeded = headerEnd + sepLen + contentLength;
        if (this.buffer.length < totalNeeded) return;

        const body = this.buffer.subarray(headerEnd + sepLen, totalNeeded).toString('utf8');
        this.buffer = this.buffer.subarray(totalNeeded);
        this._dispatchJsonText(body);
      } else {
        const nlIdx = this.buffer.indexOf(0x0a);
        if (nlIdx === -1) return;
        const line = this.buffer.subarray(0, nlIdx).toString('utf8').trim();
        this.buffer = this.buffer.subarray(nlIdx + 1);
        if (!line) continue;
        this._dispatchJsonText(line);
      }
    }
  }

  _dispatchJsonText(jsonText) {
    try {
      const parsed = JSON.parse(jsonText);
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          void this.handleRequest(item);
        }
      } else {
        void this.handleRequest(parsed);
      }
    } catch (err) {
      this.sendError(null, -32700, `Parse error: ${err.message}`);
    }
  }

  start() {
    process.stdin.on('data', (chunk) => {
      this.buffer = Buffer.concat([this.buffer, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)]);
      this._processBuffer();
    });

    process.stdin.on('end', () => {
      // Detach CDP websocket cleanly without killing persistent managed browser windows
      this.manager.cdp.close();
      process.exit(0);
    });

    process.on('SIGINT', () => {
      this.manager.cdp.close();
      process.exit(0);
    });

    process.on('SIGTERM', () => {
      this.manager.cdp.close();
      process.exit(0);
    });
  }
}

const { dataDir } = parseCliArgs(process.argv.slice(2));
const manager = new BrowserManager({ dataDir });
const server = new StdioMcpServer(manager);
server.start();
