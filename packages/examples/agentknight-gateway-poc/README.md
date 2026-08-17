# @deepseek-ai/dsh-agentknight-gateway-poc

English | [中文](README.zh.md)

Runnable comparison of two loopback AgentKnight gateway plugins under one versioned HTTP protocol. The direct adapter calls Harness Services; the ApiProxy adapter forwards an allowlisted subset through `toFetchHandler()`. This package is evidence for choosing an integration boundary, not a production authentication or endpoint-discovery implementation.

## Run the comparison

Build the repository, then launch the Web profile with the supplied patch and a fresh Harness home:

```sh
DSH_HOME=/tmp/dsh-agentknight-poc pnpm dsh --profile web \
  --patch packages/examples/agentknight-gateway-poc/cordis.patch.yml
```

The process prints `dsh web: http://127.0.0.1:<port>`. Every gateway route requires `Authorization: Bearer agentknight-poc-token`; the literal token is public fixture data. The patch binds the shared WebServer to `127.0.0.1`, requests an ephemeral port, and creates `agentknight-poc-session` with balanced synthetic turns so list, history, and event streaming require no model or API key. Reusing the same Harness home with the fixture's stable session id conflicts with its persisted prior header; use a fresh home for each run.

After this package has been published or packed, install it into the Web profile as a plain plugin dependency:

```sh
dsh plugin --profile web add @deepseek-ai/dsh-agentknight-gateway-poc
```

This example package does not declare a `dsh.bundle`; installation prints the plain-dependency warning and does not activate it. Add the root package row and config from [`cordis.patch.yml`](cordis.patch.yml) to the profile's own patch. The root plugin injects `agents`, `apiProxy`, `sessions`, `sessionQuery`, and `webServer`, then mounts both adapters and the fixture through `ctx.plugin()`. A profile must therefore provide every Service. The shipped Web profile does; the Headless profile does not provide `webServer` or `apiProxy` and cannot load this comparison plugin unchanged.

## Version 1 routes

Both prefixes provide authenticated `GET /health` and `GET /capabilities`.

| Adapter | Prefix | Operations |
|---|---|---|
| Direct Services | `/agentknight/v1/direct` | `GET /sessions`, `GET /sessions/:id/history`, `POST /sessions/:id/prompt`, `POST /sessions/:id/cancel`, `GET /events` |
| ApiProxy | `/agentknight/v1/apiproxy` | allowlisted `/api/session.*` POST requests, `/api/respond`, and `/api/events.host` or `/api/events.mux` |

The direct prompt body is `{ "content": "...", "mode": "queue" | "steer" }`; cancellation accepts `{ "keepInbox": boolean }`. These controls require a process-local live Agent. The fixture creates only a Session, so it proves list, history, and events without initiating an LLM request.

## Comparison

[`direct.ts`](src/direct.ts) is 214 lines and injects four required Services. It uses `SessionQueryEngine` for live-preferred list/history, the Session and Agent registries for process-local state, and global Cordis listeners for `session/*` and `agent/*` events. Its direct queue, steer, and cancel calls omit ApiProxy policy for cold-session resume and deduplication, subagent ownership, preset restoration, attachment admission, interaction routing, model validation, transcript presentation, and pagination.

[`apiproxy.ts`](src/apiproxy.ts) is 87 lines and injects two required Services. It retains ApiProxy's BFF behavior and wire validation while adding only loopback enforcement, capability-token authentication, route allowlisting, and the node:http-to-Fetch carrier. Its dependency on the host BFF and its RPC envelopes is broader than a business Service dependency but substantially reduces duplicated lifecycle and interaction policy. The [unary Remote proposal](../../../.agents/notes/proposed/architecture/2026-08-10-unary-apiproxy-remote-migration.md) records why session lifecycle, transcript, model, input, and interaction operations remain BFF-owned.

The direct adapter can expose raw committed Session events without the Web BFF, but `session/event` starts at subscription time and does not replay history. A client must fetch history, subscribe, and reconcile sequence numbers. ApiProxy's Host and mux streams already implement the UI-facing event protocol and interaction registries.

## Process topology and security

Cordis plugins exist inside one Harness process. Each CLI, Web, ACP, JSON-RPC, or embedded composition must load a compatible gateway plugin separately, and each process sees only its own live registries. Durable list/history can span sessions visible through that process's configured `SessionQueryEngine`; live prompt control and events cannot span processes.

An ephemeral loopback port has no discovery mechanism. A multi-process AgentKnight deployment still needs a daemon or launcher-owned registry containing process identity, endpoint, protocol version, token, and liveness, plus unregister-on-exit and stale-record cleanup. WebServer currently exposes TCP HTTP rather than Unix-domain sockets or named pipes.

Loopback limits network reachability but does not authenticate other local processes. Production use requires a randomly minted capability token delivered through an access-controlled channel, protected endpoint-registration files, token rotation, request and event limits, and explicit origin/authority policy. The existing `/api` media-type and browser-authority checks are confused-deputy defenses, not authentication; see the [browser trust decision](../../../.agents/notes/implemented/architecture/2026-07-28-api-browser-trust-boundary.md).

## Model Experience

Indirectly, through the target Agent or ApiProxy operation; the gateway registers no model-facing prompt, tool, schema, message, or result of its own.

#### KV Cache effect

No direct invalidation. Gateway queue or steer operations add the same user messages as the owning Agent APIs and therefore affect subsequent requests under their existing rules.

## Known Limitations and Deferred Work

- **No production identity or discovery** — the fixture token and ephemeral port exist only for local proof.
- **No direct cold resume or interaction implementation** — reproducing those policies would duplicate ApiProxy ownership.
- **No WebSocket carrier** — the POC uses HTTP commands and SSE events.
- **No external-model prompt proof** — queue, steer, and cancel are covered against a live test Agent without sending an LLM request; list, history, and streams are keyless.
- **No cross-process aggregation** — every endpoint reports one Harness process.
