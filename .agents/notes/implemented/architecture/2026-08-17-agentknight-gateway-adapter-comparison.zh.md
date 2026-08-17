# Agent Note: AgentKnight gateway 策略保留在 Host BFF

Status: implemented

[English](2026-08-17-agentknight-gateway-adapter-comparison.md) | 中文

## 问题

进程内 AgentKnight gateway 可以访问 Cordis 服务和事件，无需修改 AgentLoop，但能直接访问并不表示所有远程操作都属于这些服务。Session list 与 history 组合 live 和 durable 来源；prompt 控制、模型选择、冷恢复和 interaction（交互）包含 Host 策略。若在 ApiProxy 旁重新实现足够多的这些操作，就会形成第二套可能发生分歧的 BFF。

Gateway 还必须约束本地命令权限。将服务器绑定到回环地址只限制网络可达性，不能认证同一主机上的其他进程；当多个 Harness 进程并发运行时，进程内插件也不能解决端点发现。

## 决策

可运行的对照包 [`@deepseek-ai/dsh-agentknight-gateway-poc`](../../../../packages/examples/agentknight-gateway-poc/README.md) 在一套需要认证、版本化且仅限回环地址的 HTTP carrier（载体）下挂载两个 adapter（适配器）。

ApiProxy adapter 是 AgentKnight 命令、transcript（会话记录）呈现、模型操作、interaction 和 UI 事件流的推荐基础。它注入 `apiProxy` 和 `webServer`，只通过 `toFetchHandler()` 转发明确白名单，并保留 Host BFF 的校验与生命周期策略。这遵循[一元 Remote 迁移提案](../../proposed/architecture/2026-08-10-unary-apiproxy-remote-migration.md)中的职责区分：session 生命周期、transcript、模型、输入控制和有状态 interaction 属于 BFF，而非简单的业务服务调用。

Direct adapter 证明了更窄的扩展边界。它注入 `agents`、`sessions`、`sessionQuery` 和 `webServer`；使用 `SessionQueryEngine` 完成 list 和原始 history；调用进程内 live Agent 执行 queue、steer 和 cancel；并全局订阅 Session 与 Agent Cordis 事件。Direct 事件从订阅后开始交付，需要结合 history 和 sequence（序号）对账。该 adapter 适用于 Harness 原生的原始 telemetry（遥测）或未来由单一服务负责的业务操作，不适合作为 Host BFF 策略的平行实现。

两个 adapter 均拒绝未绑定到 `127.0.0.1` 的 WebServer，要求每条路由携带 Bearer capability（能力令牌），限制 JSON 请求体大小，并随 Cordis fiber（纤程）释放路由与 stream。Fixture（测试夹具）token 是有意公开的测试数据。生产集成必须生成并轮换不可预测的 token，保护其交付与端点注册表，并限制请求和事件资源。现有[浏览器信任边界](2026-07-28-api-browser-trust-boundary.md)仍独立有效：其中的媒体类型和 authority 检查防止浏览器 confused-deputy（混淆代理人）攻击，但不认证本地客户端。

每个 Harness 进程分别加载并注册自己的 gateway 端点。Launcher（启动器）或 daemon（守护进程）负责多进程发现、存活检查、陈旧注册清理与选择；仅加载插件无法跨进程聚合 live Agent registry（注册表）或事件。

## 曾考虑的替代方案

**只使用 Harness 直接服务。** 不适合作为通用 AgentKnight 命令面，因为这需要复制冷恢复与去重、subagent（子智能体）所有权检查、preset（预设）恢复、attachment（附件）准入、模型校验与持久化、transcript presenter（呈现器）与分页、interaction registry，以及端点特有错误。Direct adapter 保留为较小的原始查询与事件边界的可执行证据。

**原样暴露完整的现有 `/api` 前缀。** 否决，因为 AgentKnight 需要独立版本化且需要认证的能力白名单。窄 adapter 可以复用 ApiProxy 行为，而不授予无关的 Host、credential（凭据）、preset、workspace（工作区）或原生操作。

**只在外部 daemon 中运行 gateway。** 不适合作为唯一集成方式，因为外部进程仍需要另一套协议才能访问进程内 live Agent 和 Cordis 事件。Daemon 仍适合作为每进程内插件的端点注册表与协调器。

**把回环地址视为认证。** 否决，因为任何本地进程都能连接。回环地址仍是强制的可达性限制，并由 capability token 和受保护的发现记录补充。

## 后果

- ApiProxy adapter 有 87 行源码和两个必需服务注入；direct adapter 有 214 行源码和四个。二者共用的 HTTP、认证、stream 和释放逻辑占 219 行。
- AgentKnight 可以复用当前 Host session 与 interaction 行为，无需调用 Web server 的公开路由或复制 ApiProxy 内部实现；`toFetchHandler()` 是进程内 carrier。
- 专用 direct 插件仍可访问原始 Session history 和 Cordis 事件，但必须明确进程内与事件不重放的限制。
- Web profile 提供 ApiProxy 与 WebServer，因此可以承载此对照。Headless、ACP、JSON-RPC 和嵌入式组合需要各自兼容的 carrier 与插件入口，不会继承 Web 端点。
- 端点发现、本地 credential 交付、重连、跨进程聚合和生产资源策略仍由 AgentKnight 部署负责。
- 无 key 测试覆盖认证、direct list/history/events、live-Agent queue/steer/cancel 准入、ApiProxy 转发、回环地址拒绝和 Cordis 释放。可运行 fixture 证明完整 Web profile 加载与 HTTP/SSE 行为，但不声称外部模型请求成功。
