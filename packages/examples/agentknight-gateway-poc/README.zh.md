# @deepseek-ai/dsh-agentknight-gateway-poc

[English](README.md) | 中文

这是一个可运行的对照示例：在同一套版本化 HTTP 协议下提供两个仅限回环地址的 AgentKnight gateway（网关）插件。direct adapter（直接适配器）调用 Harness 服务，ApiProxy adapter（ApiProxy 适配器）通过 `toFetchHandler()` 转发白名单内的调用。本包用于为集成边界选择提供证据，不是生产级认证或端点发现实现。

## 运行对照示例

先构建仓库，再用全新的 Harness home 和随包提供的 patch 启动 Web profile：

```sh
DSH_HOME=/tmp/dsh-agentknight-poc pnpm dsh --profile web \
  --patch packages/examples/agentknight-gateway-poc/cordis.patch.yml
```

进程会打印 `dsh web: http://127.0.0.1:<port>`。每条 gateway 路由都要求 `Authorization: Bearer agentknight-poc-token`；这个字面 token 是公开 fixture（测试夹具）数据。patch 将共享 WebServer 绑定到 `127.0.0.1`，请求临时端口，并创建带有成对合成 turn 的 `agentknight-poc-session`，因此 list、history 和事件流无需模型或 API key。fixture 使用稳定 session id；若重复使用同一个 Harness home，其持久化旧 header 会发生冲突，因此每次运行都应使用全新的 home。

本包发布或打包后，可将其作为普通插件依赖安装进 Web profile：

```sh
dsh plugin --profile web add @deepseek-ai/dsh-agentknight-gateway-poc
```

这个示例包没有声明 `dsh.bundle`；安装会打印普通依赖警告，不会自动激活插件。需要把 [`cordis.patch.yml`](cordis.patch.yml) 中的根 package row（包条目）与配置加入 profile 自有 patch。根插件注入 `agents`、`apiProxy`、`sessions`、`sessionQuery` 和 `webServer`，再通过 `ctx.plugin()` 挂载两个 adapter 和 fixture。因此 profile 必须提供所有这些服务。随产品提供的 Web profile 满足要求；Headless profile 不提供 `webServer` 或 `apiProxy`，不能原样加载这个对照插件。

## 版本 1 路由

两个前缀均提供需要认证的 `GET /health` 和 `GET /capabilities`。

| Adapter | 前缀 | 操作 |
|---|---|---|
| Direct Services | `/agentknight/v1/direct` | `GET /sessions`、`GET /sessions/:id/history`、`POST /sessions/:id/prompt`、`POST /sessions/:id/cancel`、`GET /events` |
| ApiProxy | `/agentknight/v1/apiproxy` | 白名单内的 `/api/session.*` POST 请求、`/api/respond`，以及 `/api/events.host` 或 `/api/events.mux` |

direct prompt body 为 `{ "content": "...", "mode": "queue" | "steer" }`；cancel 接受 `{ "keepInbox": boolean }`。这些控制操作要求当前进程中存在 live Agent。fixture 只创建 Session，因此可在不发起 LLM 请求的情况下证明 list、history 和 events。

## 对比

[`direct.ts`](src/direct.ts) 共 214 行，注入四个必需服务。它使用 `SessionQueryEngine` 提供 live 优先的 list/history，使用 Session 与 Agent registry（注册表）获取进程内状态，并用全局 Cordis listener（监听器）接收 `session/*` 和 `agent/*` 事件。它直接调用 queue、steer 和 cancel，因此不包含 ApiProxy 对冷 session resume（恢复）与去重、subagent（子智能体）所有权、preset（预设）恢复、attachment（附件）准入、interaction（交互）路由、模型验证、transcript（会话记录）呈现和分页的策略。

[`apiproxy.ts`](src/apiproxy.ts) 共 87 行，注入两个必需服务。它保留 ApiProxy 的 BFF 行为和 wire（传输）校验，只增加回环地址强制、capability token（能力令牌）认证、路由白名单，以及 node:http 到 Fetch 的 carrier（载体）。它依赖 Host BFF 及其 RPC envelope（封套），依赖范围比业务服务更宽，但显著减少了重复的生命周期和 interaction 策略。[一元 Remote 提案](../../../.agents/notes/proposed/architecture/2026-08-10-unary-apiproxy-remote-migration.md)说明了 session 生命周期、transcript、模型、输入和 interaction 操作为何仍由 BFF 负责。

direct adapter 可以不经过 Web BFF 而暴露原始已提交 Session 事件，但 `session/event` 从订阅时刻开始，不重放 history。客户端必须先获取 history，再订阅，并按 sequence number（序号）对账。ApiProxy 的 Host 与 mux stream 已实现面向 UI 的事件协议和 interaction registry。

## 进程拓扑与安全

Cordis 插件存在于单个 Harness 进程内。每个 CLI、Web、ACP、JSON-RPC 或嵌入式组合都必须分别加载兼容的 gateway 插件，每个进程只能看到自己的 live registry。durable list/history 可以跨越该进程所配置 `SessionQueryEngine` 可见的 session；live prompt 控制和事件不能跨进程。

临时回环端口没有发现机制。多进程 AgentKnight 部署仍需 daemon（守护进程）或 launcher（启动器）维护注册表，其中包含进程身份、端点、协议版本、token 和存活状态，并处理退出注销与陈旧记录清理。WebServer 当前提供 TCP HTTP，而非 Unix-domain socket 或 named pipe（命名管道）。

回环地址只限制网络可达性，不能认证其他本地进程。生产使用需要随机生成的 capability token，并通过访问受控通道交付；还需要受保护的端点注册文件、token 轮换、请求与事件限制，以及明确的 origin/authority 策略。现有 `/api` 媒体类型与浏览器 authority 检查用于防御 confused deputy（混淆代理人），不构成认证；参见[浏览器信任决策](../../../.agents/notes/implemented/architecture/2026-07-28-api-browser-trust-boundary.md)。

## 模型体验

间接影响，由目标 Agent 或 ApiProxy 操作产生；gateway 自身不注册任何面向模型的提示词、工具、schema、消息或结果。

#### KV Cache 影响

不会直接失效。Gateway queue 或 steer 操作添加的 user message 与 Agent 自有 API 相同，因此按其既有规则影响后续请求。

## 已知限制与暂缓事项

- **没有生产级身份或发现机制**：fixture token 和临时端口只用于本地验证。
- **direct 实现不支持冷恢复或 interaction**：复制这些策略会重复 ApiProxy 的职责。
- **没有 WebSocket carrier**：POC 使用 HTTP 命令与 SSE 事件。
- **没有外部模型 prompt 证明**：queue、steer 和 cancel 使用 live 测试 Agent 覆盖，但不会发送 LLM 请求；list、history 和 stream 无需 key。
- **没有跨进程聚合**：每个端点只报告一个 Harness 进程。
