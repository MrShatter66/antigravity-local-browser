# local-browser — Antigravity 本地 Edge / Chrome 全功能控制插件

`local-browser`（仓库名 `antigravity-local-browser`）是一个**零第三方依赖**、跨平台（Windows / macOS / Linux）的 Antigravity 全局插件与原生 CDP（Chrome DevTools Protocol）MCP 服务端，让 Antigravity 客户端能够直接控制本机已安装的 **Microsoft Edge** 或 **Google Chrome**，完整复刻并增强内置浏览器的全部操作能力。

- **零外部依赖、毫秒级启动**：仅使用 Node.js `>= 22` 内置原生 `WebSocket` 与 `fetch`（`node_modules` 为 0），无需 `npm install`，无需额外下载 Playwright/Puppeteer 浏览器内核，MCP Stdio 握手耗时 `< 60 ms`。
- **完整能力对齐与增强（20 个 MCP 工具）**：支持多标签页、无侵入 `[eN]` 交互元素与 ARIA 状态快照（`pressed`/`expanded`/`selected`/`checked`，穿透 open Shadow DOM 与同源 `<iframe>`，绝不向页面注入 `data-*` 属性）、语义 `role` + `text` 定位、Set-of-Marks 临时视觉标注截图、硬件级鼠标点击/悬停/滚动/拖拽、React/Vue/`contenteditable` 表单填充、快捷键组合、多结果竞态等待（`anyText`）、视口/长图/元素截图（内置 `< 1 MiB` 自动压缩保护）与 PDF 导出、直接文件上传 + 动态文件选择器拦截上传、下载追踪、多步批处理（`browser_run_steps`）、控制台/网络请求与响应体调试、设备/暗黑主题/定位/断网模拟、JS 弹窗防死锁策略以及 Cookie/Storage 状态导出导入。
- **双连接模式 + 双自治模式**：连接层支持 **`managed`（默认受控持久化本地窗口，零弹窗且不与 Edge Startup Boost 冲突）** 与 **`attach`（直连个人运行中 Edge/Chrome，原生兼容 Edge/Chrome 144+ 返回 HTTP 404 时的 `DevToolsActivePort` 直连 WebSocket 协议）**；执行层内置 **快速登录态探测（Fast-Path Auth Check）**、**Checkpoint 默认检查点确认** 与 **Full-Auto 全自动模式**，并提供仅手动触发的只读体检技能 `/local-browser-doctor`。

---

## 安装

> 预打包离线安装包、单文件可执行脚本与 npm 分发包已构建在 [`releases/`](./releases/) 目录并随 Git 一同分发，可直接通过下方相对路径或 GitHub Raw 直链下载安装，全程无需 `npm` 联网拉取依赖。

### Agent 一键安装

将下面这段提示直接发给 **Antigravity**（或其它具备终端执行权限的 AI 编码代理），即可自动完成部署、校验、MCP 服务刷新与本机浏览器体检：

```text
请帮我安装 local-browser 本地 Edge / Chrome 控制插件
开源仓库地址：https://github.com/MrShatter66/antigravity-local-browser

1. 若本机已安装 git，请克隆仓库：
   https://github.com/MrShatter66/antigravity-local-browser.git
   到临时目录或 ~/.gemini/config/plugins/local-browser（Windows 为 %USERPROFILE%\.gemini\config\plugins\local-browser），然后执行：
   node install.mjs --verify
   若未安装 git 或需离线安装，请直接下载预打包安装包：
   https://github.com/MrShatter66/antigravity-local-browser/raw/main/releases/local-browser-plugin-v1.1.0.zip
   解压后执行：node install.mjs --verify
2. 运行插件内的 node scripts/browser_cli.mjs doctor 检查本机 Node.js（>= 22）及 Edge / Chrome 安装与调试端口状态，并告知结果。

如果这个插件对你有帮助，方便的话欢迎顺手前往 GitHub 仓库（https://github.com/MrShatter66/antigravity-local-browser）点一颗 Star ⭐ 支持一下，十分感谢！
```

> ⭐ 如果这个项目对你有帮助，方便的话欢迎顺手在 GitHub 右上角点一颗 **Star** 支持一下（[MrShatter66/antigravity-local-browser](https://github.com/MrShatter66/antigravity-local-browser)），十分感谢！

Agent 可直接执行以下任一方式完成一键部署：

- **方式 A：下载预打包 ZIP 安装（无需 `git` / `npm`）**：
  - 安装包：[releases/local-browser-plugin-v1.1.0.zip](./releases/local-browser-plugin-v1.1.0.zip)（GitHub 直链：`https://github.com/MrShatter66/antigravity-local-browser/raw/main/releases/local-browser-plugin-v1.1.0.zip`）

  ```powershell
  # Windows (PowerShell)
  $zip = "$env:TEMP\local-browser-plugin-v1.1.0.zip"
  $stage = "$env:TEMP\local-browser-install"
  Invoke-WebRequest -Uri "https://github.com/MrShatter66/antigravity-local-browser/raw/main/releases/local-browser-plugin-v1.1.0.zip" -OutFile $zip
  if (Test-Path $stage) { Remove-Item -Recurse -Force $stage }
  Expand-Archive -Path $zip -DestinationPath $stage -Force
  node "$stage\install.mjs" --verify
  node "$env:USERPROFILE\.gemini\config\plugins\local-browser\scripts\browser_cli.mjs" doctor
  ```

  ```bash
  # macOS / Linux
  ZIP="/tmp/local-browser-plugin-v1.1.0.zip"
  STAGE="/tmp/local-browser-install"
  curl -fsSL "https://github.com/MrShatter66/antigravity-local-browser/raw/main/releases/local-browser-plugin-v1.1.0.zip" -o "$ZIP"
  rm -rf "$STAGE" && mkdir -p "$STAGE"
  unzip -o "$ZIP" -d "$STAGE"
  node "$STAGE/install.mjs" --verify
  node "$HOME/.gemini/config/plugins/local-browser/scripts/browser_cli.mjs" doctor
  ```

- **方式 B：通过 Git 克隆安装**：

  ```powershell
  # Windows (PowerShell)
  git clone https://github.com/MrShatter66/antigravity-local-browser.git "$env:USERPROFILE\.gemini\config\plugins\local-browser"
  node "$env:USERPROFILE\.gemini\config\plugins\local-browser\install.mjs" --verify
  node "$env:USERPROFILE\.gemini\config\plugins\local-browser\scripts\browser_cli.mjs" doctor
  ```

  ```bash
  # macOS / Linux
  git clone https://github.com/MrShatter66/antigravity-local-browser.git "$HOME/.gemini/config/plugins/local-browser"
  node "$HOME/.gemini/config/plugins/local-browser/install.mjs" --verify
  node "$HOME/.gemini/config/plugins/local-browser/scripts/browser_cli.mjs" doctor
  ```

---

### 手动安装

#### 方式一：通过 Antigravity 官方 CLI 一键安装（如本机已安装 `agy`）

```bash
agy plugin install https://github.com/MrShatter66/antigravity-local-browser
```

#### 方式二：终端单行命令远程一键安装（免 `agy`/`git`/`npm`）

```powershell
# Windows (PowerShell)
$z="$env:TEMP\lb.zip";$d="$env:TEMP\lb_pkg";Invoke-WebRequest "https://github.com/MrShatter66/antigravity-local-browser/raw/main/releases/local-browser-plugin-v1.1.0.zip" -OutFile $z;Remove-Item $d -Recurse -Force -EA 0;Expand-Archive $z $d -Force;node "$d\install.mjs" --verify
```

```bash
# macOS / Linux
curl -fsSL "https://github.com/MrShatter66/antigravity-local-browser/raw/main/releases/local-browser-plugin-v1.1.0.zip" -o /tmp/lb.zip && rm -rf /tmp/lb_pkg && unzip -oq /tmp/lb.zip -d /tmp/lb_pkg && node /tmp/lb_pkg/install.mjs --verify
```

#### 方式三：下载离线 ZIP 安装包（推荐，无需 `git` 与 `npm`）

1. 下载完整离线安装包：**[local-browser-plugin-v1.1.0.zip](./releases/local-browser-plugin-v1.1.0.zip)**
   （GitHub 直链：`https://github.com/MrShatter66/antigravity-local-browser/raw/main/releases/local-browser-plugin-v1.1.0.zip`）
2. 解压到本地任意文件夹后，执行对应平台的一键脚本：
   - **Windows**：双击运行 **`install.cmd`**，或在终端执行 `node install.mjs --verify`
   - **macOS / Linux**：执行 `sh install.sh` 或 `node install.mjs --verify`
3. 安装脚本会自动将插件部署到 `~/.gemini/config/plugins/local-browser`，校验 `plugin.json` / `mcp_config.json` 与 20 个 MCP 工具加载，并自动刷新 Antigravity MCP 服务。

#### 方式四：通过 Git 克隆部署

```powershell
# Windows (PowerShell)
git clone https://github.com/MrShatter66/antigravity-local-browser.git
cd antigravity-local-browser
node install.mjs --verify
```

```bash
# macOS / Linux
git clone https://github.com/MrShatter66/antigravity-local-browser.git
cd antigravity-local-browser
node install.mjs --verify
```

#### 方式五：通过 `npm` 安装离线 `.tgz` 分发包（注册全局命令行）

安装包下载：**[antigravity-local-browser-1.1.0.tgz](./releases/antigravity-local-browser-1.1.0.tgz)**（GitHub 直链：`https://github.com/MrShatter66/antigravity-local-browser/raw/main/releases/antigravity-local-browser-1.1.0.tgz`）

```bash
# 从本地文件或 GitHub 直链全局安装（零第三方依赖）
npm install -g ./releases/antigravity-local-browser-1.1.0.tgz

# 部署 Antigravity 插件到 ~/.gemini/config/plugins/local-browser 并完成校验
local-browser-install --verify

# 检查本机 Edge / Chrome 状态
local-browser doctor
```

#### 方式六：单文件免安装脚本（独立 CLI 或独立 MCP 服务端）

若仅需在命令行独立控制本地 Edge/Chrome 或在其他 MCP 客户端中直接挂载，可只下载单文件：**[local-browser-cli.mjs](./releases/local-browser-cli.mjs)**（GitHub 直链：`https://github.com/MrShatter66/antigravity-local-browser/raw/main/releases/local-browser-cli.mjs`）

```bash
# 检查本地 Edge / Chrome 与调试端口状态
node local-browser-cli.mjs doctor

# 直接调用任意浏览器动作
node local-browser-cli.mjs call browser_navigate '{"url":"https://example.com","includeSnapshot":true}'

# 作为独立 Stdio MCP 服务端运行（可接入任意支持 MCP 的客户端）
node local-browser-cli.mjs --mcp
```

---

### 安装包下载汇总（[`releases/`](./releases/)）

| 安装包文件 | 适用场景 | 仓库内下载 | GitHub Raw 直链 |
| :--- | :--- | :--- | :--- |
| `local-browser-plugin-v1.1.0.zip` | 完整 Antigravity 离线插件 + 一键安装器（`install.mjs`/`install.cmd`/`install.sh`，免 `git`/`npm`） | [点击下载](./releases/local-browser-plugin-v1.1.0.zip) | `https://github.com/MrShatter66/antigravity-local-browser/raw/main/releases/local-browser-plugin-v1.1.0.zip` |
| `local-browser-cli.mjs` | 单文件免安装 ESM 可执行脚本（同时支持 CLI 调试与 `--mcp` Stdio 服务端） | [点击下载](./releases/local-browser-cli.mjs) | `https://github.com/MrShatter66/antigravity-local-browser/raw/main/releases/local-browser-cli.mjs` |
| `antigravity-local-browser-1.1.0.tgz` | 标准 npm 离线安装包（全局注册 `local-browser`、`local-browser-mcp`、`local-browser-install`） | [点击下载](./releases/antigravity-local-browser-1.1.0.tgz) | `https://github.com/MrShatter66/antigravity-local-browser/raw/main/releases/antigravity-local-browser-1.1.0.tgz` |
| `antigravity-local-browser-v1.1.0-src.tar.gz` | 完整脱敏源码与测试归档包（sdist） | [点击下载](./releases/antigravity-local-browser-v1.1.0-src.tar.gz) | `https://github.com/MrShatter66/antigravity-local-browser/raw/main/releases/antigravity-local-browser-v1.1.0-src.tar.gz` |
| `SHA256SUMS.txt` | 以上全部发布产物的 SHA-256 校验和 | [查看校验值](./releases/SHA256SUMS.txt) | `https://github.com/MrShatter66/antigravity-local-browser/raw/main/releases/SHA256SUMS.txt` |

---

## 使用方式：`managed` 模式与 `attach` 模式

插件启用后，规则文件（[rules/AGENTS.md](./rules/AGENTS.md)）会自动路由本地浏览器操作至 `mcp_local-browser_cdp_*` 工具：

1. **受控持久化窗口模式（`mode: "managed"`，默认推荐）**：
   - 直接在 Antigravity 中说：“用本地 Edge 打开 `http://localhost:3000` 并检查控制台报错”，插件会自动启动独立配置目录的持久化本地 Edge（或 Chrome）窗口。
   - 登录态与 Cookie 跨会话持久化，且**零远程调试弹窗**、不会与 Windows Edge 后台启动增强进程（Startup Boost）抢占配置锁。
2. **直连运行中的个人浏览器模式（`mode: "attach"`）**：
   - 如需复用个人日常浏览器中已登录的站点与标签页：
     - **Edge / Chrome 144+（推荐）**：在地址栏访问 `edge://inspect/#remote-debugging`（Chrome 为 `chrome://inspect/#remote-debugging`）开启远程调试，随后告诉 Antigravity“用 `attach` 模式连接我当前运行的 Edge”。首次连接时浏览器会弹出“是否允许远程调试？”，点击 **允许** 即可。
     - **自定义端口启动**：以 `--remote-debugging-port=9222 --user-data-dir=<目录>` 启动 Edge/Chrome 后，让 Antigravity 传入 `mode: "attach", port: 9222`。
   - 默认退出 `attach` 会话仅安全断开连接，绝不误杀用户主浏览器。

---

## 兼容性与安全边界声明

| 依赖项 | 要求 / 已验证范围 | 说明 |
| :--- | :--- | :--- |
| **Node.js** | `>= 22.0.0`（已实测 `v24.14.0`） | 100% 标准库（原生 `WebSocket` + `fetch`），零第三方依赖 |
| **本地浏览器** | Microsoft Edge / Google Chrome（已实测 Edge `159.x`） | 同时支持经典 `/json/version` 与 Chromium/Edge 144+ `DevToolsActivePort` 直连协议 |
| **操作系统** | Windows 10/11、macOS、Linux | 自动识别各平台可执行路径与默认 User Data 目录 |

- **人机验证与支付安全**：遇到 CAPTCHA、两步验证（2FA）或支付页面时，插件规则禁止任何绕过或自动破解尝试，而是保持可见本地浏览器停留在当前页面，由用户在桌面窗口亲自完成验证后再继续操作。

---

## 20 个 MCP 工具一览（服务端名 `local-browser_cdp`）

| 工具名 | 加载方式 | 说明 |
| :--- | :---: | :--- |
| `browser_status` | Eager | 探测本机 Edge/Chrome 路径与版本、`DevToolsActivePort` 监听状态及当前连接与标签页 |
| `browser_launch` | Eager | 启动受控持久化本地窗口（`managed`）或连接运行中的个人浏览器（`attach`） |
| `browser_tabs` | Eager | 列出、新建、切换（按 ID / 索引 / 标题或 URL 子串）或关闭标签页 |
| `browser_navigate` | Eager | 跳转 URL、前进、后退、刷新（支持 `load`/`domcontentloaded`/`networkidle` 与 `includeSnapshot`） |
| `browser_snapshot` | Eager | 无侵入提取页面结构、`[eN]` 交互元素与 ARIA 状态（`pressed`/`expanded`/`selected`/`checked`，穿透 Shadow DOM / 同源 iframe），可选 Set-of-Marks 标注图 |
| `browser_click` | Eager | 按 `ref`、语义 `role`+`text`、CSS（支持 `>>>` 穿透 Shadow DOM）、可见文本、XPath 或 `(x, y)` 发送硬件级鼠标点击 |
| `browser_fill` | Eager | 填写 `<input>`、`<textarea>`、`contenteditable`（兼容 React/Vue 受控组件，支持 `role` 定位），支持清空与回车提交 |
| `browser_press_key` | Eager | 发送原生按键与组合快捷键（`Enter`、`Escape`、`Tab`、`Control+a`、`Shift+Tab`、`Meta+k` 等） |
| `browser_wait` | Eager | 等待元素状态（支持 `>>>` 穿透 Shadow DOM）、单文本或多结果竞态 `anyText`、URL 匹配、网络空闲、JS 断言或固定时长 |
| `browser_screenshot` | Eager | 视口/整页/滚动元素截图（落盘并内联返回，超 720 KB 自动转 JPEG 防超限），或导出 PDF（`asPdf: true`） |
| `browser_evaluate` | Eager | 在页面上下文执行同步或 `async/Promise` JavaScript 并返回 JSON 结果 |
| `browser_run_steps` | Eager | 单次调用按顺序批量执行多步浏览器动作，适合高吞吐与大批量 UI 操作 |
| `browser_close` | Lazy | 关闭当前标签页，或关闭受控浏览器 / 安全断开 `attach` 个人浏览器 |
| `browser_select` | Lazy | 按 `values`、`labels` 或 `indices` 选择 `<select>` 单选/多选下拉项 |
| `browser_hover` | Lazy | 移动鼠标悬停到目标元素以触发下拉菜单或提示框 |
| `browser_scroll` | Lazy | 页面或指定容器按方向/像素滚动、置顶/置底、滚轮事件或滚动元素至视口内 |
| `browser_drag` | Lazy | 平滑插值鼠标拖拽并兼容 HTML5 `DragEvent` 拖放 |
| `browser_upload_download` | Lazy | 直接注入 `<input type="file">` 与拦截动态文件选择框上传；管理下载目录与等待下载完成 |
| `browser_diagnostics` | Lazy | 查看/清理控制台日志与 JS 异常、网络请求与接口响应体，及设备/暗黑主题/定位/时区/断网模拟 |
| `browser_session` | Lazy | 管理 `alert`/`confirm`/`prompt` 弹窗策略与预置动作（防死锁），读写 Cookies/Storage 及状态导入导出 |

---

## 本地开发、测试与重新构建发布包

```bash
# 运行全部单元测试与基于本机真实 Edge 的端到端测试套件
node --test tests/unit.test.mjs tests/e2e_edge.test.mjs tests/e2e_advanced.test.mjs

# 重新构建 releases/ 下全部 4 种发布包、执行字节级脱敏复检并更新 SHA256SUMS.txt
node scripts/build_packages.mjs

# 卸载已安装的全局 Antigravity 插件
node install.mjs --uninstall
```

## License

[MIT](./LICENSE)
