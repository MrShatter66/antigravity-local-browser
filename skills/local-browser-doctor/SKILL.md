---
name: local-browser-doctor
description: >-
  Manual read-only health check and troubleshooting skill for the local-browser plugin:
  audits Node.js runtime (>= 22), installed local Edge/Chrome binaries and versions,
  live DevToolsActivePort TCP status, Antigravity MCP server readiness (local-browser_cdp),
  and plugin bundle integrity without launching browser windows or mutating state.
  Invoke only when explicitly triggered by the user (e.g., /local-browser-doctor).
disable-model-invocation: true
---

# Local Browser Doctor (Read-Only Health & Sync Audit)

Perform a strictly read-only, zero-side-effect diagnostic audit of the `local-browser` plugin and local Edge/Chrome environment.

## Core Principles

1. **Strictly Read-Only**: Never launch new browser windows, never navigate or mutate pages, never close existing user browsers, and never modify user configuration files during diagnosis.
2. **Actionable Output**: Report concrete pass/warn/fail status with exact remediation steps for any issue found.

## Audit Steps

### Step 1: Check Installed Plugin & Live MCP Server Status

1. Call `mcp_local-browser_cdp_browser_status` (if `local-browser_cdp` tools are currently mounted) to verify live MCP connectivity, detected browsers, active connection state, and `DevToolsActivePort` TCP listening status.
2. If `local-browser_cdp` tools are unavailable or errored, run the standalone zero-dependency CLI check:
   ```powershell
   node "$env:USERPROFILE\.gemini\config\plugins\local-browser\scripts\browser_cli.mjs" doctor
   ```
   (On macOS/Linux: `node "$HOME/.gemini/config/plugins/local-browser/scripts/browser_cli.mjs" doctor`.)

### Step 2: Audit Runtime, Browser & `attach` Readiness

Verify each item from the `doctor` / `browser_status` output:
1. **Node.js Runtime**: Version must be `>= 22.0.0` with `hasNativeWebSocket: true` and `hasNativeFetch: true`.
2. **Local Browser Binaries**: At least one of Microsoft Edge (`edge.installed`) or Google Chrome (`chrome.installed`) must be detected.
3. **`attach` Mode Readiness (Optional)**: Inspect `devToolsActivePort.listening`:
   - If `true`: note the port and remind the user that Edge/Chrome 144+ prompts *"Allow remote debugging?"* on first attach (`connectTimeoutMs` defaults to 60s).
   - If `false` or `null`: note that `managed` mode works out of the box with zero setup, and list `edge://inspect/#remote-debugging` / `chrome://inspect/#remote-debugging` if the user wants `attach` mode.

### Step 3: Verify Antigravity Language Server Discovery (Optional)

When `ANTIGRAVITY_LS_ADDRESS` is available, query `GetMcpServerStates` (filtered strictly to `local-browser_cdp`) to verify `status: "MCP_SERVER_STATUS_READY"`, `toolCount: 20`, and `toolErrors: []`.

### Step 4: Present Structured Audit Summary

Report a concise status table covering:
- Node.js version & native WebSocket/fetch support
- Detected Edge & Chrome paths/versions
- `DevToolsActivePort` attach readiness
- `local-browser_cdp` MCP server status & tool count
- Recommended next action (if any warning/failure was detected)
