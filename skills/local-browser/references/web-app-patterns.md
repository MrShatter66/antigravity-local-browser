# Modern Web App Automation Patterns (`local-browser`)

Reusable workflow recipes for driving complex authenticated SPA web apps (such as GitHub, Google Flow, Notion, Gmail, or internal admin consoles) reliably through local Edge or Chrome.

## 1. Fast-Path Authentication Check

Before asking the user to sign in, always verify whether an authenticated session is already active:

1. Call `browser_tabs({ action: "list" })` — if a tab is already open on the target origin, switch to it instead of opening duplicate sessions.
2. Otherwise navigate directly to the canonical landing URL (`includeSnapshot: true`), avoiding legacy redirect URLs that may bounce through SSO.
3. Combine three live signals:
   - **DOM / ARIA Snapshot**: presence of user avatar / `Account` button, workspace actions (e.g., `+ New project`, `Create`), and absence of `Sign in` / `Log in`.
   - **URL**: remains on the application host rather than `accounts.*` / `/login`.
   - **Network (`browser_diagnostics({ action: "network" })`)**: authenticated API calls returning HTTP `200` (not `401`/`403`).
4. If signed in, proceed immediately without pausing. Only pause when actually blocked on a login screen, 2FA, or CAPTCHA.

## 2. Deterministic ARIA Toggle & Popover Verification

Modern Angular/React web apps frequently use ARIA attributes instead of native `<input type="checkbox">` controls:

- Inspect `pressed=true|false`, `expanded=true|false`, `selected=true|false`, and `checked=true|false` in `browser_snapshot` before toggling a switch so you never accidentally flip a setting backward.
- Use `role` + `text` when DOM order shifts dynamically:
  - Toggle button: `browser_click({ role: "button", text: "Flow Agent" })` (verify `pressed=false` afterward)
  - Switch tab: `browser_click({ role: "tab", text: "Templates" })` (verify `selected=true` afterward)
  - Open menu item: `browser_click({ role: "menuitem", text: "Download" })`

## 3. Racing Long-Running Async Jobs (`anyText`)

When waiting for video/image generation, report exports, or CI checks:

1. Avoid polling manually in a loop or blocking on a single success string when an error/quota banner might appear early.
2. Call `browser_wait` with `anyText` listing both success and failure markers:
   ```json
   {
     "anyText": ["Download", "Ready", "Error", "Failed", "Policy", "Sign in"],
     "timeoutMs": 120000
   }
   ```
3. Branch cleanly based on `matchedText` / `matchedIndex` returned by `browser_wait`.

## 4. Checkpoint vs. Full-Auto Autonomy

- **Checkpoint Mode (default)** for irreversible, external-facing, destructive, or paid-credit actions:
  1. Fill all fields, upload any local files directly via `browser_upload_download` (no sandbox staging copy needed), and read live cost/summary text from the page.
  2. Present a concise pre-flight summary to the user and ask for confirmation before clicking the final submit/publish/pay button.
- **Full-Auto Mode** (when the user explicitly requests `"全自动"`, `"不用问我"`, `"auto mode"`, `"full-auto"`, `"run unattended"`, or `"batch without asking"`):
  1. Execute multi-step preparation, generation/submission, visual verification (`browser_screenshot`), and downloads end-to-end.
  2. Still pause immediately on hard safety boundaries: login/2FA, CAPTCHA/anti-bot verification, or payment/quota walls.
