# Agent Note: Keep AgentKnight gateway policy in the Host BFF

Status: implemented

English | [中文](2026-08-17-agentknight-gateway-adapter-comparison.zh.md)

## Problem

An in-process AgentKnight gateway can access Cordis Services and events without changing AgentLoop, but direct access does not imply that every remote operation belongs on those Services. Session listing and history combine live and durable sources; prompt control, model selection, cold resume, and interactions carry Host policy. Reimplementing enough of those operations beside ApiProxy risks a second, divergent BFF.

The gateway must also constrain local command authority. Binding a server to loopback limits network reachability but does not authenticate another process on the host, and a process-local plugin does not solve endpoint discovery when several Harness processes run concurrently.

## Decision

The runnable comparison package [`@deepseek-ai/dsh-agentknight-gateway-poc`](../../../../packages/examples/agentknight-gateway-poc/README.md) mounts two adapters under one authenticated, versioned loopback HTTP carrier.

The ApiProxy adapter is the preferred foundation for AgentKnight commands, transcript presentation, model operations, interactions, and UI event streams. It injects `apiProxy` and `webServer`, forwards only an explicit allowlist through `toFetchHandler()`, and retains the Host BFF's validation and lifecycle policy. This follows the ownership distinction in the [unary Remote migration proposal](../../proposed/architecture/2026-08-10-unary-apiproxy-remote-migration.md): session lifecycle, transcript, model, input control, and stateful interactions are BFF domains rather than simple business-Service calls.

The direct adapter demonstrates the narrower extension boundary. It injects `agents`, `sessions`, `sessionQuery`, and `webServer`; uses `SessionQueryEngine` for list and raw history; calls process-local live Agents for queue, steer, and cancel; and subscribes globally to Session and Agent Cordis events. Direct event delivery is post-subscription and requires history-plus-sequence reconciliation. This adapter is suitable for Harness-native raw telemetry or future business operations with a single Service owner, not as a parallel implementation of Host BFF policy.

Both adapters reject a WebServer not bound to `127.0.0.1`, require a Bearer capability on every route, cap JSON request bodies, and dispose routes and streams with their Cordis fiber. The fixture token is intentionally public test data. A production integration mints and rotates an unpredictable token, protects its delivery and endpoint registry, and applies request and event resource limits. The existing [browser trust boundary](2026-07-28-api-browser-trust-boundary.md) remains independently authoritative: its media-type and authority checks prevent browser confused-deputy attacks but do not authenticate local clients.

Every Harness process loads and registers its own gateway endpoint. A launcher or daemon owns multi-process discovery, liveness, stale-registration cleanup, and selection; plugin loading alone cannot aggregate live Agent registries or events across processes.

## Alternatives considered

**Use only direct Harness Services.** Rejected for the general AgentKnight command plane because it requires duplicating cold resume and deduplication, subagent ownership checks, preset restoration, attachment admission, model validation and persistence, transcript presenters and pagination, interaction registries, and endpoint-specific errors. The direct adapter remains as executable evidence for the smaller raw-query and event boundary.

**Expose the complete existing `/api` prefix unchanged.** Rejected because AgentKnight needs an independently versioned and authenticated capability allowlist. A narrow adapter can reuse ApiProxy behavior without granting unrelated Host, credential, preset, workspace, or native operations.

**Run the gateway only as an external daemon.** Rejected as the sole integration because an external process would need another protocol to reach process-local live Agents and Cordis events. A daemon remains useful as the endpoint registry and coordinator for per-process in-process plugins.

**Treat loopback as authentication.** Rejected because any local process can connect. Loopback remains a mandatory reachability restriction, complemented by a capability token and protected discovery records.

## Consequences

- The ApiProxy adapter is 87 source lines and has two required Service injections; the direct adapter is 214 source lines and has four. Shared HTTP, authentication, streaming, and disposal code occupies 219 lines for both.
- AgentKnight can reuse current Host session and interaction behavior without calling the Web server's public route or copying ApiProxy internals; `toFetchHandler()` is the in-process carrier.
- Raw Session history and Cordis events remain available to specialized direct plugins, with explicit process-local and replay limitations.
- The Web profile can host the comparison because it supplies ApiProxy and WebServer. Headless, ACP, JSON-RPC, and embedded compositions require their own compatible carrier and plugin entry rather than inheriting the Web endpoint.
- Endpoint discovery, local credential delivery, reconnection, cross-process aggregation, and production resource policy remain AgentKnight deployment responsibilities.
- Keyless tests cover authentication, direct list/history/events, live-Agent queue/steer/cancel admission, ApiProxy forwarding, loopback refusal, and Cordis disposal. The runnable fixture proves full Web-profile loading and HTTP/SSE behavior without claiming that an external model request succeeds.
