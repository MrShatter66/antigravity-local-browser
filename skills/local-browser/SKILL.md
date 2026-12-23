---
name: local-browser
description: >-
  Control the user's local Microsoft Edge or Google Chrome browser via native CDP
  with full parity to Antigravity's built-in browser: navigation, untouched-DOM
  [eN] snapshots with ARIA states (pressed/expanded/selected/checked) across Shadow DOM
  and iframes, semantic role+text targeting, Set-of-Marks visual annotation, clicking,
  React/Vue/contenteditable form filling, keyboard shortcuts, drag/scroll, multi-outcome
  anyText waiting, screenshots/PDF, file upload/download, JS dialog handling,
  cookies/storage, console/network inspection, and batch step execution. Activate when
  controlling local Edge or Chrome.
---

# Local Edge & Chrome Browser Automation (`local-browser`)

This skill describes how to operate the `local-browser` plugin's 20 MCP tools (`mcp_local-browser_cdp_*`) reliably on local Microsoft Edge (`msedge`) and Google Chrome (`chrome`).

## 1. Choosing Connection Mode (`managed` vs `attach`)

1. **Managed Persistent Window (`mode: "managed"`, default & recommended)**:
   - Call `browser_navigate` directly on turn 1 — it auto-launches local Edge (or Chrome if Edge is absent, or pass `browser: "chrome"` / `"edge"` in `browser_launch`).
   - Uses a dedicated persistent profile under `${PLUGIN_DATA}/profiles/<browser>/<profileName>`, so cookies and logins persist across tasks, zero remote-debugging permission dialogs appear, and it never conflicts with Windows Edge Startup Boost (`--no-startup-window`).
2. **Attach to Running Personal Browser (`mode: "attach"`)**:
   - Call `browser_launch({ mode: "attach", browser: "edge", connectTimeoutMs: 60000 })` (or `"chrome"`, optionally passing `port` or `wsEndpoint`).
   - Automatically handles **both** classic `http://127.0.0.1:<port>/json/version` AND modern Edge/Chrome 144+ `DevToolsActivePort` direct WebSocket connections (where `/json/version` returns HTTP 404).
   - Once attached, open a **new tab** via `browser_tabs({ action: "new", url: "..." })` rather than overwriting the user's existing tabs.
   - When done, call `browser_close({ closeBrowser: true })` (without `forceCloseAttached`) to detach cleanly without terminating the user's personal browser.

## 2. Standard Interaction Loop (`[eN]` Refs, ARIA States & Semantic `role`)

1. Navigate and grab interactive refs in one call:
   - `browser_navigate({ url: "http://localhost:3000", waitUntil: "load", includeSnapshot: true })`
2. Inspect `[e1]`, `[e2]`, ... interactive elements — including `[shadow]`, `[iframe]`, and live ARIA states (`pressed=true|false`, `expanded=true|false`, `selected=true|false`, `checked=true|false`).
3. Prefer semantic targeting over brittle CSS selectors:
   - By snapshot ref: `browser_click({ ref: "e5" })`
   - By semantic ARIA/HTML `role` + `text`: `browser_click({ role: "button", text: "Start generation" })`, `browser_click({ role: "tab", text: "Templates" })`
   - By CSS (`>>>` supports shadow/iframe piercing), `text`, `xpath`, or `(x, y)`
   - Fill controlled inputs / rich-text editors: `browser_fill({ ref: "e2", value: "hello@example.com", pressEnter: false })`
   - Dropdowns & shortcuts: `browser_select({ ref: "e8", labels: ["China"] })`, `browser_press_key({ key: "Control+Enter" })`
4. For icon-only UIs, canvas apps, or visual verification:
   - Call `browser_snapshot({ annotateScreenshot: true })` for Set-of-Marks `[eN]` badges drawn on a temporary overlay screenshot, or `browser_screenshot({ fullPage: true })`.

## 3. Multi-Outcome Waiting, Uploads, Downloads & Dialogs

- **Racing async outcomes (`anyText`)**: For long-running generation, export, or build tasks, wait for either success or failure signals simultaneously:
  - `browser_wait({ anyText: ["Download", "Completed", "Error", "Policy", "Sign in"], timeoutMs: 120000 })`
- **Direct `<input type="file">` upload**: `browser_upload_download({ action: "upload", selector: "input[type=file]", filePaths: ["..."] })` (works directly with any local workspace file, even on `display: none` inputs — no sandbox staging required).
- **Dynamic file-chooser upload**: `browser_upload_download({ action: "upload", triggerRef: "e7", filePaths: ["..."] })`.
- **Download tracking**: `browser_upload_download({ action: "wait_download", triggerRef: "e9" })` waits for completion and returns exact `filePath`.
- **JavaScript `alert`/`confirm`/`prompt`**: Default `auto_dismiss` clears `alert()`/`beforeunload` without deadlocking CDP. Pre-arm answers before clicking via `browser_session({ action: "arm_dialog", accept: true, promptText: "confirmed" })`.

## 4. Complex Web Apps, Auth Fast-Path & Autonomy Modes

For authenticated SPA & AI web-app workflows (Fast-Path Authentication Check, Checkpoint vs Full-Auto mode, toggle/ARIA state calibration, and batch recipes), read [Web App Automation Patterns](./references/web-app-patterns.md).

## 5. Batch Workflows & Frontend Diagnostics

- **Bulk / multi-step UI work**: Use `browser_run_steps({ steps: [...] })` (supports `navigate` with optional `navAction: "goto"|"back"|"forward"|"reload"`, `click`, `fill`, `press_key`, `select`, `hover`, `scroll`, `drag`, `wait`, `evaluate`, `snapshot`, `screenshot`).
- **Debugging local web apps**:
  - `browser_diagnostics({ action: "console", level: "error" })`
  - `browser_diagnostics({ action: "network", onlyErrors: true })` & `browser_diagnostics({ action: "response_body", requestId: "..." })`
  - `browser_diagnostics({ action: "emulate", width: 390, height: 844, mobile: true, colorScheme: "dark" })`

## 6. Standalone CLI & Manual Diagnostics

- Invoke `/local-browser-doctor` for a read-only plugin, browser, and MCP health audit.
- Or run standalone CLI diagnostics:
  ```powershell
  node "${PLUGIN_ROOT}/scripts/browser_cli.mjs" doctor
  node "${PLUGIN_ROOT}/scripts/browser_cli.mjs" tools
  ```
