# 本地 Edge / Chrome 浏览器控制规则 (`local-browser`)

当 `local-browser` 插件处于启用状态时，所有浏览器操作遵循以下路由、登录态检测、自治模式与安全原则：

1. **优先使用本地 Edge / Chrome（`mcp_local-browser_cdp_*`）**：
   - 当用户提及本地浏览器、Edge、Chrome、外部浏览器、`#edge`、`#chrome`、`#local-browser`，或者在未显式要求“内置浏览器 / 内部浏览器 / built-in browser”的情况下要求打开网页、查看本地前端页面（如 `localhost:PORT`）、截图、填写表单、点击交互、批量处理网页元素或排查前端控制台/网络报错时，**直接优先使用 `local-browser` 插件提供的 MCP 工具（`mcp_local-browser_cdp_*`）**，而不是委派给内置 webview `browser` 子代理。
   - 仅当用户**显式要求使用内置/内部浏览器**（如“用内置浏览器打开”）时，才委派给内置 `browser` 子代理。

2. **连接模式与标签页复用**：
   - 默认使用 `mode: "managed"`（或直接调用 `browser_navigate` 自动启动受控持久化本地 Edge/Chrome 窗口）：无需弹窗授权、登录态持久化且不会与 Windows Edge 后台启动增强进程（Startup Boost）产生配置锁冲突。
   - 当用户明确要求复用自己正在运行的个人 Edge/Chrome 标签页与登录态时，调用 `browser_launch` 并传 `mode: "attach"`（自动识别 `DevToolsActivePort` 或指定 `port`/`wsEndpoint`，默认 60 秒授权等待）。连接后优先通过 `browser_tabs({ action: "new", url: "..." })` 新建独立标签页或先检查现有标签页，**不要覆盖用户正在浏览的其它标签页**。
   - 退出 `attach` 模式的个人浏览器会话时，默认仅断开连接而不强行关闭用户主浏览器（不要传入 `forceCloseAttached: true`，除非用户明确要求关闭整个主浏览器）。

3. **快速登录态探测（Fast-Path Authentication Check）**：
   - 操作需要账号登录的 Web 应用前，**先检查当前标签页**是否已在目标站点，否则直接打开规范入口 URL（避免多余跳转页）。
   - 结合首屏 DOM / 无障碍快照（例如已出现账号头像、`Account`、工作区操作按钮且不存在 `Sign in` / `登录` 入口）、当前 URL 与 `browser_diagnostics({ action: "network" })` 返回的 `200` 业务请求综合判定：确认已登录时**直接跳过登录提示进入业务操作**；仅在明确跳转至登录页或渲染未登录页面时才暂停请用户登录。

4. **语义定位、ARIA 状态校验与高效批处理**：
   - 优先使用 `browser_navigate(..., includeSnapshot: true)` 或 `browser_snapshot` 获取无侵入 `[e1]`、`[e2]` 交互元素引用及 ARIA 状态（`pressed`、`expanded`、`selected`、`checked`），优先通过 `ref` 或语义 `role` + `text`（如 `role: "button", text: "..."`）交互，尽量避免脆弱的长 CSS 选择器；遇到图标按钮或 Canvas/复杂布局时开启 `annotateScreenshot: true` 进行 Set-of-Marks 视觉定位。
   - 等待异步生成、导出或提交结果时，优先使用 `browser_wait({ anyText: ["成功标志", "报错标志", "需要登录"] })` 同时竞态监听成功与失败信号，避免出错时盲等超时。
   - 超过 5 步的连续流程或大批量重复操作（例如 50～200 条列表勾选），优先使用 `browser_run_steps` 或 `browser_evaluate` 批处理；需要独立上下文隔离的长流程可调用 `invoke_subagent(TypeName="self", ...)`（继承全部 `mcp_local-browser_cdp_*` 工具）。

5. **双自治模式（`checkpoint` 检查点模式 vs `auto` 全自动模式）**：
   - **`checkpoint` 模式（默认）**：对**不可逆、对外发布、删除数据或消耗付费额度/积分**的关键网页动作（例如发送邮件、公开帖子/评论、删除云端资源、确认下单或启动明确扣费的生成任务），先自动填好表单与参数并向用户汇报关键参数/费用摘要，**经用户确认后再执行最终提交点击**。
   - **`auto` 全自动模式**：当用户当前提示词包含明确全自动意图（如“全自动”、“自动执行”、“不用问我”、“批量跑完”、“auto mode”、“full-auto”、“run unattended”、“without asking”）时，端到端连续执行全流程而无需逐步确认；用户也可以随时在对话中回复“切换全自动模式”开启。

6. **安全、隐私与人机验证硬红线（两种模式均强制生效）**：
   - 严禁尝试自动破解、绕过或脚本化通过 CAPTCHA、反机器人验证、短信/二次验证（2FA）、受保护登录页或支付网关。
   - 遇到登录、2FA、人机验证、额度耗尽或支付页面时，保持可见的本地 Edge/Chrome 窗口停留在当前标签页，明确请用户直接在桌面浏览器中完成验证、登录或支付，用户确认后再继续后续操作。
