---
name: local-browser
description: >-
  Control the user's local Microsoft Edge or Google Chrome browser via native CDP
  with full parity to Antigravity's built-in browser: navigation, untouched-DOM
  [eN] snapshots across Shadow DOM and iframes, Set-of-Marks visual annotation,
  clicking, React/Vue form filling, keyboard shortcuts, drag/scroll, screenshots/PDF,
  file upload/download, JS dialog handling, cookies/storage, console/network inspection,
  and batch step execution. Activate when controlling local Edge or Chrome.
---

# Local Edge & Chrome Browser Automation (`local-browser`)

This skill describes how to operate the `local-browser` plugin's 20 MCP tools (`mcp_local-browser_cdp_*`) reliably on local Microsoft Edge (`msedge`) and Google Chrome (`chrome`).

## 1. Choosing Connection Mode (`managed` vs `attach`)

1. **Managed Persistent Window (`mode: "managed"`, default & recommended)**:
   - You can call `browser_navigate` directly on turn 1 — it auto-launches local Edge (or Chrome if Edge is absent, or pass `browser: "chrome"` / `"edge"` in `browser_launch`).
   - Uses a dedicated persistent profile under `${PLUGIN_DATA}/profiles/<browser>/<profileName>`, so cookies and logins persist across tasks, zero remote-debugging permission dialogs appear, and it never conflicts with Windows Edge Startup Boost (`--no-startup-window`).
2. **Attach to Running Personal Browser (`mode: "attach"`)**:
   - Call `browser_launch({ mode: "attach", browser: "edge" })` (or `"chrome"`, optionally passing `port` or `wsEndpoint`).
   - Automatically handles **both** classic `http://127.0.0.1:<port>/json/version` AND modern Edge/Chrome 144+ `DevToolsActivePort` direct WebSocket connections (where `/json/version` returns HTTP 404).
   - If the user's personal browser prompts *"Allow remote debugging?"*, pause and ask the user to click **Allow**, then retry `browser_launch`.
   - When done, call `browser_close({ closeBrowser: true })` to detach cleanly without terminating the user's personal browser.

## 2. Standard Interaction Loop (`[eN]` Ref Workflow)

1. Navigate and grab interactive refs in one call:
   - `browser_navigate({ url: "http://localhost:3000", waitUntil: "load", includeSnapshot: true })`
2. Inspect the returned `[e1]`, `[e2]`, ... interactive elements (includes open Shadow DOM `[shadow]` and same-origin `[iframe]` elements without mutating page DOM attributes).
3. Interact by `ref` (fastest & most resilient) or fallback to `selector` (`>>>` supports shadow piercing), `text`, `xpath`, or `(x, y)`:
   - `browser_click({ ref: "e5" })`
   - `browser_fill({ ref: "e2", value: "hello@example.com", pressEnter: false })`
   - `browser_select({ ref: "e8", labels: ["China"] })`
   - `browser_press_key({ key: "Control+Enter" })`
4. For icon-only UIs, canvas apps, or visual verification:
   - Call `browser_snapshot({ annotateScreenshot: true })` to get Set-of-Marks `[eN]` badges drawn on a temporary overlay screenshot, or `browser_screenshot({ fullPage: true })`.

## 3. File Uploads, Downloads & Dialogs

- **Direct `<input type="file">` upload**: `browser_upload_download({ action: "upload", selector: "input[type=file]", filePaths: ["C:/path/to/file.png"] })` (works even if the input is `display: none`).
- **Dynamic file-chooser upload** (when clicking a button dynamically creates an unattached file input): `browser_upload_download({ action: "upload", triggerRef: "e7", filePaths: ["C:/path/to/file.png"] })`.
- **Download tracking**: `browser_upload_download({ action: "wait_download", triggerRef: "e9" })` clicks the download link and waits until the file finishes saving to disk, returning its exact `filePath`.
- **JavaScript `alert`/`confirm`/`prompt`**: Default policy (`auto_dismiss`) automatically clears `alert()`/`beforeunload` so CDP never deadlocks. To confirm or input text into an upcoming dialog, pre-arm it before clicking:
  - `browser_session({ action: "arm_dialog", accept: true, promptText: "confirmed" })`

## 4. Batch Workflows & Frontend Diagnostics

- **Bulk / multi-step UI work**: Use `browser_run_steps({ steps: [...] })` to execute sequences of `navigate`, `click`, `fill`, `press_key`, `select`, `scroll`, `wait`, `evaluate`, `snapshot`, and `screenshot` in one call.
- **Debugging local web apps**:
  - `browser_diagnostics({ action: "console", level: "error" })` to inspect uncaught exceptions and console errors.
  - `browser_diagnostics({ action: "network", onlyErrors: true })` and `browser_diagnostics({ action: "response_body", requestId: "..." })` to inspect failing API calls.
  - `browser_diagnostics({ action: "emulate", width: 390, height: 844, mobile: true, colorScheme: "dark" })` for responsive and dark-mode testing.

## 5. Standalone CLI Troubleshooting

When troubleshooting outside MCP:

```powershell
node "${PLUGIN_ROOT}/scripts/browser_cli.mjs" doctor
node "${PLUGIN_ROOT}/scripts/browser_cli.mjs" tools
```
