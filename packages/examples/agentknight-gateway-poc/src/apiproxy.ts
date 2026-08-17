/**
 * AgentKnight gateway comparison plugin backed by ApiProxy's Fetch carrier.
 */

import type { Context } from '@deepseek-ai/cordis'
import { toFetchHandler } from '@deepseek-ai/dsh-host-apiproxy'
import type {} from '@deepseek-ai/dsh-host-webserver'
import {
  AGENTKNIGHT_PROTOCOL_VERSION,
  forwardFetch,
  GatewayConfigSchema,
  isAuthorized,
  registerPrefixRoute,
  relativePath,
  respond,
  type GatewayConfig,
  validateGateway,
  writeJson,
} from './common.ts'

export const name = 'agentknight-gateway-apiproxy-poc'
export const inject = ['apiProxy', 'webServer']
export const Config = GatewayConfigSchema

const ALLOWED_RPC_METHODS = new Set([
  'session.list',
  'session.history',
  'session.models',
  'session.selectModel',
  'session.prompt',
  'session.updateQueue',
  'session.cancel',
])

const OPERATIONS = [
  ...ALLOWED_RPC_METHODS,
  'events.host',
  'events.mux',
  'interaction.respond',
]

/** Mount the ApiProxy-backed comparison routes. */
export function apply(ctx: Context, rawConfig: GatewayConfig): void {
  const config = validateGateway(ctx, rawConfig)
  const carrier = toFetchHandler(ctx.apiProxy)

  registerPrefixRoute(ctx, ctx.webServer, config.prefix, (req, res) => respond(res, async () => {
    if (!isAuthorized(req, config.token)) {
      writeJson(res, 401, { error: 'unauthorized' })
      return
    }

    const path = relativePath(req, config.prefix)
    if (req.method === 'GET' && path === '/health') {
      writeJson(res, 200, {
        adapter: 'apiproxy',
        protocolVersion: AGENTKNIGHT_PROTOCOL_VERSION,
        status: 'ok',
      })
      return
    }
    if (req.method === 'GET' && path === '/capabilities') {
      writeJson(res, 200, {
        adapter: 'apiproxy',
        operations: OPERATIONS,
        protocolVersion: AGENTKNIGHT_PROTOCOL_VERSION,
        transport: { commands: 'http', events: ['sse'] },
      })
      return
    }

    if (path === '/api/respond') {
      await forwardFetch(req, res, carrier.fetch, path)
      return
    }
    if (req.method === 'GET' && (path === '/api/events.host' || path === '/api/events.mux')) {
      await forwardFetch(req, res, carrier.fetch, path)
      return
    }
    const method = path.startsWith('/api/') ? path.slice('/api/'.length) : ''
    if (req.method !== 'POST' || !ALLOWED_RPC_METHODS.has(method)) {
      writeJson(res, 404, { error: 'not found' })
      return
    }
    await forwardFetch(req, res, carrier.fetch, path)
  }))
}
