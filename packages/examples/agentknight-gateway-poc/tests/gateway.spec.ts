import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import AgentRegistry, { Inbox, type Agent } from '@deepseek-ai/dsh-agent'
import type { ApiProxy } from '@deepseek-ai/dsh-host-apiproxy'
import WebServer from '@deepseek-ai/dsh-host-webserver'
import SessionStore, { SessionId } from '@deepseek-ai/dsh-session'
import SessionQueryEngine, {
  type SessionEventSearchPage,
  type SessionEventSearchRequest,
  type SessionSearchExecContext,
  type SessionSearchHit,
  type SessionSearchPage,
  type SessionSearchRequest,
} from '@deepseek-ai/dsh-session-query'
import * as ApiProxyGateway from '../src/apiproxy.ts'
import * as DirectGateway from '../src/direct.ts'

const TOKEN = 'test-token'
const contexts: Context[] = []

class TestSessionQuery extends SessionQueryEngine {
  override searchSessions(
    _request: SessionSearchRequest,
    _exec?: SessionSearchExecContext,
  ): Promise<SessionSearchPage<SessionSearchHit>> {
    return Promise.resolve({ items: [] })
  }

  override async searchEvents(
    request: SessionEventSearchRequest,
    _exec?: SessionSearchExecContext,
  ): Promise<SessionEventSearchPage> {
    return {
      session: (await this.readSession(request.sessionId)).session,
      items: [],
    }
  }
}

function url(ctx: Context, path: string): string {
  return `http://127.0.0.1:${String(ctx.webServer.port)}${path}`
}

function authorized(init: RequestInit = {}): RequestInit {
  const headers = new Headers(init.headers)
  headers.set('authorization', `Bearer ${TOKEN}`)
  return {
    ...init,
    headers,
  }
}

async function directContext(): Promise<Context> {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(SessionStore)
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(TestSessionQuery)
  await ctx.plugin(WebServer, { host: '127.0.0.1', port: 0 })
  await ctx.plugin(DirectGateway, { prefix: '/agentknight/v1/direct', token: TOKEN })
  return ctx
}

function stubAgent(ctx: Context, sessionId: string): {
  agent: Agent
  cancel: ReturnType<typeof vi.fn>
  followup: ReturnType<typeof vi.fn>
  steer: ReturnType<typeof vi.fn>
} {
  const session = ctx.sessions.create(SessionId(sessionId))
  const cancel = vi.fn()
  const followup = vi.fn()
  const steer = vi.fn()
  return {
    agent: {
      id: session.id,
      options: {},
      session,
      inbox: new Inbox(session, { claimed: () => {}, discarded: () => {}, inserted: () => {} }),
      status: 'idle',
      ctx: new Context(),
      cancel,
      followup,
      inject: () => {},
      runMaintenance: task => task(new AbortController().signal),
      send: () => {},
      steer,
      whenIdle: () => Promise.resolve(),
    },
    cancel,
    followup,
    steer,
  }
}

async function readSseFrame(reader: ReadableStreamDefaultReader<Uint8Array>): Promise<string> {
  const decoder = new TextDecoder()
  let buffered = ''
  while (!buffered.includes('\n\n')) {
    const chunk = await reader.read()
    if (chunk.done) throw new Error('SSE stream ended before a complete frame')
    buffered += decoder.decode(chunk.value, { stream: true })
  }
  return buffered.slice(0, buffered.indexOf('\n\n'))
}

afterEach(async () => {
  await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
})

describe('direct-service gateway', () => {
  it('serves health, logical session list, validated history, and global session events', async () => {
    const ctx = await directContext()
    const session = ctx.sessions.create(SessionId('direct-history'))
    session.append('turn/start', { turn: 1 })
    session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })

    expect((await fetch(url(ctx, '/agentknight/v1/direct/health'))).status).toBe(401)

    const health = await (await fetch(
      url(ctx, '/agentknight/v1/direct/health'),
      authorized(),
    )).json() as { adapter: string; liveSessions: number }
    expect(health).toMatchObject({ adapter: 'direct', liveSessions: 1 })

    const listed = await (await fetch(
      url(ctx, '/agentknight/v1/direct/sessions'),
      authorized(),
    )).json() as { sessions: Array<{ header: { id: string }; live: boolean }> }
    expect(listed.sessions).toHaveLength(1)
    expect(listed.sessions[0]?.header.id).toBe('direct-history')
    expect(listed.sessions[0]?.live).toBe(true)

    const history = await (await fetch(
      url(ctx, '/agentknight/v1/direct/sessions/direct-history/history'),
      authorized(),
    )).json() as { events: Array<{ type: string }> }
    expect(history.events.map(event => event.type)).toEqual(['turn/start', 'turn/end'])

    const controller = new AbortController()
    const eventResponse = await fetch(
      url(ctx, '/agentknight/v1/direct/events'),
      authorized({ signal: controller.signal }),
    )
    const reader = eventResponse.body!.getReader()
    expect(await readSseFrame(reader)).toContain('event: ready')
    session.append('turn/start', { turn: 2 })
    expect(await readSseFrame(reader)).toContain('"type":"turn/start"')
    controller.abort()
  })

  it('calls live Agent queue, steer, and cancel methods without an LLM request', async () => {
    const ctx = await directContext()
    const fixture = stubAgent(ctx, 'direct-agent')
    ctx.agents.register(fixture.agent)

    const prompt = async (mode: 'queue' | 'steer'): Promise<Response> => fetch(
      url(ctx, '/agentknight/v1/direct/sessions/direct-agent/prompt'),
      authorized({
        body: JSON.stringify({ content: `${mode} me`, mode }),
        headers: { 'content-type': 'application/json' },
        method: 'POST',
      }),
    )
    expect((await prompt('queue')).status).toBe(202)
    expect((await prompt('steer')).status).toBe(202)
    expect(fixture.followup).toHaveBeenCalledWith(expect.objectContaining({
      content: [{ type: 'text', text: 'queue me' }],
      source: { kind: 'user' },
    }))
    expect(fixture.steer).toHaveBeenCalledWith(expect.objectContaining({
      content: [{ type: 'text', text: 'steer me' }],
      source: { kind: 'user' },
    }))

    const cancelled = await fetch(
      url(ctx, '/agentknight/v1/direct/sessions/direct-agent/cancel'),
      authorized({
        body: JSON.stringify({ keepInbox: true }),
        headers: { 'content-type': 'application/json' },
        method: 'POST',
      }),
    )
    expect(cancelled.status).toBe(202)
    expect(fixture.cancel).toHaveBeenCalledWith({ kind: 'user' }, { keepInbox: true })
  })

  it('removes routes when the plugin fiber unloads', async () => {
    const ctx = new Context()
    contexts.push(ctx)
    await ctx.plugin(SessionStore)
    await ctx.plugin(AgentRegistry)
    await ctx.plugin(TestSessionQuery)
    await ctx.plugin(WebServer, { host: '127.0.0.1', port: 0 })
    const fiber = await ctx.plugin(DirectGateway, {
      prefix: '/agentknight/v1/direct',
      token: TOKEN,
    })
    await fiber.dispose()
    expect((await fetch(url(ctx, '/agentknight/v1/direct/health'), authorized())).status).toBe(404)
  })
})

describe('ApiProxy gateway', () => {
  it('forwards an allowlisted RPC through toFetchHandler', async () => {
    const listImpl: ApiProxy['sessions']['list'] = async request => ({
      rpcId: request.rpcId,
      result: { ok: true as const, value: { items: [] } },
      type: 'server-response',
    })
    const list = vi.fn(listImpl)
    const ctx = new Context()
    contexts.push(ctx)
    await ctx.plugin(WebServer, { host: '127.0.0.1', port: 0 })
    // The carrier reaches only sessions.list in this focused fixture.
    ctx.provide('apiProxy', { sessions: { list } } as unknown as ApiProxy)
    await ctx.plugin(ApiProxyGateway, {
      prefix: '/agentknight/v1/apiproxy',
      token: TOKEN,
    })

    const body = {
      method: 'session.list',
      payload: {},
      rpcId: 'agentknight-test',
      type: 'client-request',
    }
    const response = await fetch(
      url(ctx, '/agentknight/v1/apiproxy/api/session.list'),
      authorized({
        body: JSON.stringify(body),
        headers: { 'content-type': 'application/json' },
        method: 'POST',
      }),
    )
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      rpcId: 'agentknight-test',
      result: { ok: true, value: { items: [] } },
      type: 'server-response',
    })
    expect(list).toHaveBeenCalledOnce()
  })

  it('refuses to mount over a non-loopback WebServer', async () => {
    const ctx = new Context()
    contexts.push(ctx)
    await ctx.plugin(WebServer, { host: '0.0.0.0', port: 0 })
    ctx.provide('apiProxy', {} as ApiProxy)
    await expect(ctx.plugin(ApiProxyGateway, {
      prefix: '/agentknight/v1/apiproxy',
      token: TOKEN,
    })).rejects.toThrow('webServer must bind 127.0.0.1')
  })
})
