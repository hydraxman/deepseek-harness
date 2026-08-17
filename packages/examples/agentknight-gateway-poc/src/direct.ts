/**
 * AgentKnight gateway comparison plugin backed directly by Harness services.
 */

import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { SessionId, type Session } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-session-persistence'
import type {} from '@deepseek-ai/dsh-session-query'
import type {} from '@deepseek-ai/dsh-host-webserver'
import {
  AGENTKNIGHT_PROTOCOL_VERSION,
  GatewayConfigSchema,
  GatewayHttpError,
  isAuthorized,
  readJson,
  registerPrefixRoute,
  relativePath,
  respond,
  type GatewayConfig,
  validateGateway,
  writeJson,
} from './common.ts'

export const name = 'agentknight-gateway-direct-poc'
export const inject = ['agents', 'sessions', 'sessionQuery', 'webServer']
export const Config = GatewayConfigSchema

const OPERATIONS = [
  'session.list',
  'session.history',
  'session.prompt.queue',
  'session.prompt.steer',
  'session.cancel',
  'session.events',
]

interface PromptBody {
  content: string
  mode: 'queue' | 'steer'
}

function promptBody(value: unknown): PromptBody {
  if (typeof value !== 'object' || value === null) {
    throw new GatewayHttpError(400, 'prompt body must be an object')
  }
  const { content, mode } = value as Record<string, unknown>
  if (typeof content !== 'string' || content.length === 0) {
    throw new GatewayHttpError(400, 'prompt content must be a non-empty string')
  }
  if (mode !== 'queue' && mode !== 'steer') {
    throw new GatewayHttpError(400, 'prompt mode must be "queue" or "steer"')
  }
  return { content, mode }
}

function cancelBody(value: unknown): { keepInbox: boolean } {
  if (value === undefined) return { keepInbox: false }
  if (typeof value !== 'object' || value === null) {
    throw new GatewayHttpError(400, 'cancel body must be an object')
  }
  const keepInbox = (value as Record<string, unknown>).keepInbox
  if (keepInbox !== undefined && typeof keepInbox !== 'boolean') {
    throw new GatewayHttpError(400, 'keepInbox must be a boolean')
  }
  return { keepInbox: keepInbox ?? false }
}

async function optionalJson(req: IncomingMessage): Promise<unknown> {
  if (req.headers['content-length'] === '0') return undefined
  return readJson(req)
}

function routeSession(path: string, operation: 'history' | 'prompt' | 'cancel'): SessionId | undefined {
  const match = new RegExp(`^/sessions/([^/]+)/${operation}$`).exec(path)
  if (match === null) return undefined
  try {
    return SessionId(decodeURIComponent(match[1] as string))
  } catch {
    throw new GatewayHttpError(400, 'session id is not valid URL encoding')
  }
}

function requireAgent(ctx: Context, id: SessionId): Agent {
  const agent = ctx.agents.get(id)
  if (agent === undefined) throw new GatewayHttpError(404, `live agent "${id}" was not found`)
  return agent
}

function openEventStream(res: ServerResponse, clients: Set<ServerResponse>): void {
  res.writeHead(200, {
    'cache-control': 'no-cache',
    connection: 'keep-alive',
    'content-type': 'text/event-stream',
  })
  res.write(`event: ready\ndata: ${JSON.stringify({ protocolVersion: AGENTKNIGHT_PROTOCOL_VERSION })}\n\n`)
  clients.add(res)
  res.once('close', () => { clients.delete(res) })
}

function broadcast(clients: Set<ServerResponse>, type: string, data: unknown): void {
  const frame = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`
  for (const client of clients) {
    if (client.destroyed) clients.delete(client)
    else client.write(frame)
  }
}

/** Mount direct-service routes and global live event listeners. */
export function apply(ctx: Context, rawConfig: GatewayConfig): void {
  const config = validateGateway(ctx, rawConfig)
  const eventClients = new Set<ServerResponse>()

  ctx.on('session/created', (session: Session) => {
    broadcast(eventClients, 'session.created', { session: session.header })
  }, { global: true })
  ctx.on('session/disposed', (session: Session) => {
    broadcast(eventClients, 'session.disposed', { sessionId: session.id })
  }, { global: true })
  ctx.on('session/event', (session: Session, event) => {
    broadcast(eventClients, 'session.event', { event, sessionId: session.id })
  }, { global: true })
  ctx.on('agent/created', ({ agent }) => {
    broadcast(eventClients, 'agent.created', { sessionId: agent.id, status: agent.status })
  }, { global: true })
  ctx.on('agent/disposed', ({ agent }) => {
    broadcast(eventClients, 'agent.disposed', { sessionId: agent.id })
  }, { global: true })
  ctx.on('agent/status', ({ agent, status }) => {
    broadcast(eventClients, 'agent.status', { sessionId: agent.id, status })
  }, { global: true })

  ctx.effect(() => () => {
    for (const client of eventClients) client.end()
    eventClients.clear()
  }, 'agentknight direct event streams')

  registerPrefixRoute(ctx, ctx.webServer, config.prefix, (req, res) => respond(res, async () => {
    if (!isAuthorized(req, config.token)) {
      writeJson(res, 401, { error: 'unauthorized' })
      return
    }

    const path = relativePath(req, config.prefix)
    if (req.method === 'GET' && path === '/health') {
      writeJson(res, 200, {
        adapter: 'direct',
        liveAgents: ctx.agents.list().length,
        liveSessions: ctx.sessions.list().length,
        protocolVersion: AGENTKNIGHT_PROTOCOL_VERSION,
        status: 'ok',
      })
      return
    }
    if (req.method === 'GET' && path === '/capabilities') {
      writeJson(res, 200, {
        adapter: 'direct',
        operations: OPERATIONS,
        protocolVersion: AGENTKNIGHT_PROTOCOL_VERSION,
        services: {
          agents: true,
          sessionPersistence: ctx.get('sessionPersistence') !== undefined,
          sessionQuery: true,
          sessions: true,
        },
        transport: { commands: 'http', events: ['sse'] },
      })
      return
    }
    if (req.method === 'GET' && path === '/sessions') {
      const sessions = await ctx.sessionQuery.listSessions()
      writeJson(res, 200, {
        sessions: sessions.map(session => ({
          ...session,
          liveAgent: ctx.agents.get(session.header.id) !== undefined,
        })),
      })
      return
    }
    if (req.method === 'GET' && path === '/events') {
      openEventStream(res, eventClients)
      return
    }

    const historyId = routeSession(path, 'history')
    if (req.method === 'GET' && historyId !== undefined) {
      writeJson(res, 200, await ctx.sessionQuery.readSession(historyId))
      return
    }
    const promptId = routeSession(path, 'prompt')
    if (req.method === 'POST' && promptId !== undefined) {
      const body = promptBody(await readJson(req))
      const agent = requireAgent(ctx, promptId)
      const message = createUserMessage({
        content: [{ type: 'text', text: body.content }],
        source: { kind: 'user' },
      })
      if (body.mode === 'steer') agent.steer(message)
      else agent.followup(message)
      writeJson(res, 202, { accepted: true, messageId: message.id, mode: body.mode })
      return
    }
    const cancelId = routeSession(path, 'cancel')
    if (req.method === 'POST' && cancelId !== undefined) {
      const body = cancelBody(await optionalJson(req))
      requireAgent(ctx, cancelId).cancel({ kind: 'user' }, { keepInbox: body.keepInbox })
      writeJson(res, 202, { accepted: true, keepInbox: body.keepInbox })
      return
    }
    writeJson(res, 404, { error: 'not found' })
  }))
}
