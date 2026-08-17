/**
 * Package-owned invariant companion for `@deepseek-ai/dsh-agentknight-gateway-poc`.
 * @module @deepseek-ai/dsh-agentknight-gateway-poc/invariant
 */

/* jscpd:ignore-start */
import type { Context } from '@deepseek-ai/cordis'
import type { InvariantInstaller } from '@deepseek-ai/dsh-invariants'

const PACKAGE_NAME = '@deepseek-ai/dsh-agentknight-gateway-poc'

/** Cordis companion plugin name. */
export const name = 'agentknight-gateway-poc-invariant'
/** Service required before the companion can reserve package ownership. */
export const inject = ['invariants']

/**
 * No runtime invariant: this comparison package owns no durable data; route
 * disposal, event delivery, and both adapters are covered by executable tests.
 */
const install: InvariantInstaller = () => {}

/**
 * Register this package's invariant companion.
 * @param ctx - Cordis context carrying the invariant service.
 * @returns the installed registration's disposer after setup succeeds.
 */
export const apply = (ctx: Context): Promise<() => void> =>
  Promise.resolve(ctx.invariants.register(PACKAGE_NAME, install))
/* jscpd:ignore-end */
