/**
 * Keyless live-session fixture used by the runnable gateway comparison.
 */

import type { Context } from '@deepseek-ai/cordis'
import { SessionId, type Session } from '@deepseek-ai/dsh-session'
import z from '@deepseek-ai/schemastery'

export const name = 'agentknight-gateway-seed-session'
export const inject = ['sessions']

/** Seed-session configuration. */
export interface Config {
  /** Interval between balanced synthetic turns. */
  intervalMs: number
  /** Stable session id exposed by the example. */
  sessionId: string
}

export const Config: z<Config> = z.object({
  intervalMs: z.natural().min(100).required(),
  sessionId: z.string().required(),
})

function appendTurn(session: Session, turn: number): void {
  session.append('turn/start', { turn })
  session.append('turn/end', { turn, reason: { kind: 'completed' } })
}

/** Create one keyless session and append balanced turns for history and SSE probes. */
export function apply(ctx: Context, config: Config): void {
  const session = ctx.sessions.create(SessionId(config.sessionId))
  let turn = 1
  appendTurn(session, turn)
  const timer = setInterval(() => {
    turn += 1
    appendTurn(session, turn)
  }, config.intervalMs)
  ctx.effect(() => () => { clearInterval(timer) }, 'agentknight seed turns')
}
