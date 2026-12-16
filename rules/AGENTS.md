# 本地 Edge / Chrome 浏览器控制规则 (`local-browser`)

当 `local-browser` 插件处于启用状态时，所有浏览器操作遵循以下路由与安全原则：

1. **优先使用本地 Edge / Chrome（`mcp_local-browser_cdp_*`）**：
   - 当用户提及本地浏览器、Edge、Chrome、外部浏览器、`#edge`、`#chrome`、`#local-browser`，或者在未显式要求“内置浏览器 / 内部浏览器 / built-in browser”的情况下要求打开网页、查看本地前端页面（如 `localhost:PORT`）、截图、填写表单、点击交互、批量处理网页元素或排查前端控制台/网络报错时，**直接优先使用 `local-browser` 插件提供的 MCP 工具（`mcp_local-browser_cdp_*`）**，而不是委派给内置 webview `browser` 子代理。
   - 仅当用户**显式要求使用内置/内部浏览器**（如“用内置浏览器打开”）时，才委派给内置 `browser` 子代理。
2. **连接模式选择**：
   - 默认使用 `mode: "managed"`（或直接调用 `browser_navigate` 自动启动受控持久化本地 Edge/Chrome 窗口）：无需弹窗授权、登录态持久化且不会与 Windows Edge 后台启动增强进程（Startup Boost）产生配置锁冲突。
   - 当用户明确要求复用自己正在运行的个人 Edge/Chrome 标签页与登录态时，调用 `browser_launch` 并传 `mode: "attach"`（自动识别 `DevToolsActivePort` 或指定 `port`/`wsEndpoint`）。若 Edge/Chrome 144+ 首次连接弹出“是否允许远程调试”确认框，提示用户在浏览器中点击“允许”后重试。
3. **高效交互与批量处理**：
   - 优先使用 `browser_navigate(..., includeSnapshot: true)` 或 `browser_snapshot` 获取无侵入 `[e1]`、`[e2]` 交互元素引用，再通过 `ref` 调用 `browser_click`、`browser_fill`、`browser_select`；遇到图标按钮或 Canvas/复杂布局时开启 `annotateScreenshot: true` 进行 Set-of-Marks 视觉定位。
   - 超过 5 步的连续流程或大批量重复操作（例如 50～200 条列表勾选），优先使用 `browser_run_steps` 或 `browser_evaluate` 批处理；需要独立上下文隔离的长流程可调用 `invoke_subagent(TypeName="self", ...)`（继承全部 `mcp_local-browser_cdp_*` 工具）。
4. **安全、隐私与人机验证红线**：
   - 严禁尝试自动破解、绕过或脚本化通过 CAPTCHA、反机器人验证、短信/二次验证（2FA）或支付网关。遇到此类页面时，保持可见的本地 Edge/Chrome 窗口停留在当前标签页，明确请用户直接在桌面浏览器中完成验证、登录或支付，用户确认后再继续后续操作。
   - 退出 `attach` 模式的个人浏览器会话时，默认仅断开连接而不强行关闭用户主浏览器（不要传入 `forceCloseAttached: true`，除非用户明确要求关闭整个主浏览器）。
