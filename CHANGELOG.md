# Changelog

All notable changes to `antigravity-local-browser` (`local-browser`) will be documented in this file.

## [1.1.0] - 2026-12-21

### Added
- **ARIA State Snapshots & Semantic `role` Targeting** (`src/dom_injected.mjs`, `src/browser_manager.mjs`, `src/tool_schemas.mjs`):
  - `browser_snapshot` now reports live ARIA states (`pressed`, `expanded`, `selected`, `checked`, `current`) on interactive controls (toggles, tabs, switches, accordions) without mutating page DOM attributes.
  - Added `role` semantic locator support (`button`, `tab`, `switch`, `link`, `textbox`, `combobox`, `menuitem`, etc., resolving both explicit `[role]` and implicit HTML tag roles) across `browser_click`, `browser_fill`, `browser_select`, `browser_hover`, `browser_scroll`, and `browser_screenshot`.
- **Multi-Outcome Async Waiting (`anyText`)**:
  - `browser_wait` now accepts `anyText: string[]` to race multiple completion/error signals simultaneously and immediately return `{ waited: true, condition: "anyText", matchedText, matchedIndex }`.
- **Fast-Path Auth Check & Checkpoint / Full-Auto Autonomy Modes (`rules/AGENTS.md`)**:
  - Added Fast-Path Authentication Check combining current-tab, DOM/ARIA snapshot, URL, and `browser_diagnostics` network `200` signals to skip redundant login pauses.
  - Added Checkpoint Mode (default confirmation before irreversible, external-publish, destructive, or paid-credit actions) and Full-Auto Mode (auto-enabled from user prompt cues while enforcing hard safety boundaries for login/2FA, CAPTCHA, and payment).
- **Progressive References & Manual-Only Health Check Skill**:
  - Added progressive-disclosure reference guide `skills/local-browser/references/web-app-patterns.md`.
  - Added strictly read-only manual diagnostic skill `skills/local-browser-doctor/SKILL.md` (`disable-model-invocation: true`, triggered via `/local-browser-doctor`).
  - Documented official Antigravity CLI installation (`agy plugin install https://github.com/MrShatter66/antigravity-local-browser`) in `README.md`.

## [1.0.0] - 2026-12-16

### Added
- **Zero-Dependency Native CDP MCP Server (`local-browser_cdp`)**:
  - Pure Node.js `>= 22` ESM implementation using native `WebSocket` and `fetch` with zero `node_modules` dependencies and `< 60 ms` MCP stdio startup.
  - Supports both standard MCP newline-delimited JSON-RPC 2.0 and `Content-Length` framing auto-detection, with `stdout` strictly isolated from debug logs.
- **Dual Connection Modes (`managed` & `attach`)**:
  - `managed` (default): Launches or reuses a persistent dedicated local Microsoft Edge or Google Chrome window with isolated `--user-data-dir`, avoiding conflicts with Windows Edge Startup Boost (`--no-startup-window`) and requiring zero remote-debugging confirmation prompts.
  - `attach`: Connects to already-running personal Edge/Chrome instances via explicit `wsEndpoint`, `port` (supporting both classic HTTP `/json/version` and Chromium/Edge 144+ `DevToolsActivePort` direct WebSocket when `/json/version` returns HTTP 404), or auto-discovered default profile `DevToolsActivePort` with live TCP reachability validation. Safe non-destructive detach by default.
  - Persistent `session.json` reconnection across MCP server restarts.
- **20 MCP Tools with Full Built-in Browser & DevTools Parity**:
  - Untouched-DOM `[eN]` interactive snapshots using in-memory `WeakRef`/`Map` (never mutating DOM attributes), penetrating open Shadow DOM (including cross-realm Shadow DOM inside same-origin `<iframe>`), filtering native `<select>` `<option>` noise, deduplicating nested `contenteditable` nodes, and supporting temporary Set-of-Marks (`annotateScreenshot: true`) visual overlays.
  - Trusted hardware-level CDP mouse clicks, hover, drag-and-drop (plus HTML5 `DragEvent` synthesis), wheel/container scrolling, React/Vue/`contenteditable`-compatible input filling, modifier key combos, `<select>` selection, Shadow-aware waiting (`>>>`), viewport/full-page/scrolled-element screenshots (with automatic `< 720 KB` inline JPEG compression guard), PDF export, direct + intercepted file-chooser uploads, download tracking, batch step runner (`browser_run_steps`), console/network/response-body diagnostics + mobile/dark-mode/timezone/offline emulation, JS dialog deadlock prevention (`auto_dismiss`, `auto_accept`, `manual`, `arm_dialog`), and Cookies/Storage state export & import.
- **Antigravity Plugin Bundle & Pre-Built Distribution Artifacts (`releases/`)**:
  - Bundled `plugin.json`, `mcp_config.json`, `rules/AGENTS.md`, `skills/local-browser/SKILL.md`, `assets/logo.svg`, and cross-platform one-click installers (`install.mjs`, `install.cmd`, `install.sh`).
  - Deterministic zero-dependency release packager (`scripts/build_packages.mjs`) generating `local-browser-plugin-v1.0.0.zip`, standalone single-file `local-browser-cli.mjs` (CLI + `--mcp`), offline npm tarball `antigravity-local-browser-1.0.0.tgz`, clean source archive `antigravity-local-browser-v1.0.0-src.tar.gz`, and `SHA256SUMS.txt`.

### Compatibility Matrix
- **Node.js**: `>= 22.0.0` (standard library only, zero third-party packages).
- **Local Browsers**: Microsoft Edge (`msedge`) & Google Chrome (`chrome` / `chromium`), verified on Microsoft Edge `159.x` (including Edge/Chrome 144+ `inspect/#remote-debugging` `DevToolsActivePort` protocol).
- **Operating Systems**: Windows 10/11, macOS (Apple Silicon & Intel), Linux.
