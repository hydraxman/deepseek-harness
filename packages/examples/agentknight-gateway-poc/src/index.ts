/**
 * Runnable composition of the AgentKnight gateway comparison plugins.
 * @module @deepseek-ai/dsh-agentknight-gateway-poc
 */

import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import * as ApiProxyGateway from './apiproxy.ts'
import * as DirectGateway from './direct.ts'
import * as SeedSession from './seed.ts'

export {
  AGENTKNIGHT_PROTOCOL_VERSION,
  GatewayConfigSchema,
  type GatewayConfig,
} from './common.ts'

export const name = 'agentknight-gateway-poc'
export const inject = ['agents', 'apiProxy', 'sessions', 'sessionQuery', 'webServer']

/** Configuration for both adapters and the keyless live-session fixture. */
export interface Config {
  /** Route prefix for the ApiProxy-backed adapter. */
  apiProxyPrefix: string
  /** Route prefix for the direct-service adapter. */
  directPrefix: string
  /** Interval between the seed session's balanced synthetic turns. */
  seedIntervalMs: number
  /** Stable session id exposed by the example. */
  seedSessionId: string
  /** Authorization value shared by both adapters. */
  token: string
}

export const Config: z<Config> = z.object({
  apiProxyPrefix: z.string().required(),
  directPrefix: z.string().required(),
  seedIntervalMs: z.natural().min(100).required(),
  seedSessionId: z.string().required(),
  token: z.string().required(),
})

/** Mount both adapters and the keyless session fixture under one Loader entry. */
export function apply(ctx: Context, config: Config): void {
  ctx.plugin(DirectGateway, { prefix: config.directPrefix, token: config.token })
  ctx.plugin(ApiProxyGateway, { prefix: config.apiProxyPrefix, token: config.token })
  ctx.plugin(SeedSession, {
    intervalMs: config.seedIntervalMs,
    sessionId: config.seedSessionId,
  })
}
