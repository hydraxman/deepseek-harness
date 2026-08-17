/**
 * Shared HTTP carrier helpers for the AgentKnight gateway comparison.
 */

import { timingSafeEqual } from 'node:crypto'
import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import type { WebServer } from '@deepseek-ai/dsh-host-webserver'
import z from '@deepseek-ai/schemastery'

/** Version of the example's AgentKnight HTTP protocol. */
export const AGENTKNIGHT_PROTOCOL_VERSION = 1

const MAX_REQUEST_BYTES = 64 * 1024

/** Configuration shared by both comparison plugins. */
export interface GatewayConfig {
  /** Absolute route prefix without a trailing slash. */
  prefix: string
  /** Bearer token required on every route, including health. */
  token: string
}

/** Loader schema shared by both comparison plugins. */
export const GatewayConfigSchema: z<GatewayConfig> = z.object({
  prefix: z.string().required(),
  token: z.string().required(),
})

/** HTTP failure with a client-visible status and message. */
export class GatewayHttpError extends Error {
  /** Create a carrier failure. */
  constructor(readonly status: number, message: string) {
    super(message)
    this.name = 'GatewayHttpError'
  }
}

/**
 * Validate shared config and refuse a non-loopback WebServer.
 * @param ctx - Plugin context carrying the injected WebServer.
 * @param config - Adapter route and authentication configuration.
 * @returns The validated configuration.
 */
export function validateGateway(ctx: Context, config: GatewayConfig): GatewayConfig {
  if (!config.prefix.startsWith('/') || config.prefix === '/' || config.prefix.endsWith('/')) {
    throw new Error('agentknight gateway: prefix must be an absolute path without a trailing slash')
  }
  if (config.token.length === 0) {
    throw new Error('agentknight gateway: token must not be empty')
  }
  if (ctx.webServer.host !== '127.0.0.1') {
    throw new Error('agentknight gateway: webServer must bind 127.0.0.1')
  }
  return config
}

/**
 * Return whether the request carries the configured bearer capability.
 * @param req - Incoming gateway request.
 * @param token - Configured capability token.
 * @returns Whether the Authorization header matches.
 */
export function isAuthorized(req: IncomingMessage, token: string): boolean {
  const expected = Buffer.from(`Bearer ${token}`)
  const actual = Buffer.from(req.headers.authorization ?? '')
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}

/**
 * Write one JSON response.
 * @param res - Outgoing HTTP response.
 * @param status - HTTP status code.
 * @param body - JSON-serializable response value.
 */
export function writeJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, {
    'cache-control': 'no-store',
    'content-type': 'application/json; charset=utf-8',
  })
  res.end(JSON.stringify(body))
}

/**
 * Execute a route operation and convert expected carrier failures to JSON.
 * @param res - Outgoing HTTP response.
 * @param operation - Route operation to execute.
 */
export async function respond(
  res: ServerResponse,
  operation: () => void | Promise<void>,
): Promise<void> {
  try {
    await operation()
  } catch (error: unknown) {
    if (res.headersSent) {
      res.destroy(error instanceof Error ? error : new Error(String(error)))
      return
    }
    const status = error instanceof GatewayHttpError ? error.status : 500
    const message = error instanceof Error ? error.message : String(error)
    writeJson(res, status, { error: message })
  }
}

/**
 * Parse one bounded JSON request body.
 * @param req - Incoming request whose body contains JSON.
 * @returns The parsed JSON value.
 */
export async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const buffer = Buffer.from(chunk as Uint8Array)
    total += buffer.byteLength
    if (total > MAX_REQUEST_BYTES) {
      throw new GatewayHttpError(413, `request body exceeds ${String(MAX_REQUEST_BYTES)} bytes`)
    }
    chunks.push(buffer)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown
  } catch {
    throw new GatewayHttpError(400, 'request body is not JSON')
  }
}

/**
 * Return the pathname relative to a registered prefix route.
 * @param req - Incoming request.
 * @param prefix - Registered absolute route prefix.
 * @returns The path below the prefix.
 */
export function relativePath(req: IncomingMessage, prefix: string): string {
  const pathname = new URL(req.url ?? '/', 'http://agentknight.local').pathname
  return pathname === prefix ? '/' : pathname.slice(prefix.length)
}

function copyHeaders(headers: IncomingHttpHeaders): Headers {
  const copied = new Headers()
  for (const [name, value] of Object.entries(headers)) {
    if (value === undefined || name === 'host' || name === 'content-length' || name === 'connection') continue
    if (Array.isArray(value)) {
      for (const item of value) copied.append(name, item)
    } else {
      copied.set(name, value)
    }
  }
  return copied
}

/**
 * Forward one node:http request through a Fetch-compatible carrier.
 * @param req - Incoming node:http request.
 * @param res - Outgoing node:http response.
 * @param fetcher - Fetch-compatible ApiProxy carrier.
 * @param pathname - ApiProxy path to invoke.
 */
export async function forwardFetch(
  req: IncomingMessage,
  res: ServerResponse,
  fetcher: typeof fetch,
  pathname: string,
): Promise<void> {
  const method = req.method ?? 'GET'
  const body = method === 'GET' || method === 'HEAD'
    ? undefined
    : Buffer.from(JSON.stringify(await readJson(req)))
  const controller = new AbortController()
  const abort = (): void => { controller.abort(new Error('AgentKnight client disconnected')) }
  req.once('aborted', abort)
  res.once('close', abort)
  try {
    const upstream = await fetcher(new Request(`http://agentknight.local${pathname}`, {
      method,
      headers: copyHeaders(req.headers),
      ...body === undefined ? {} : { body },
      signal: controller.signal,
    }))
    for (const [name, value] of upstream.headers) res.setHeader(name, value)
    res.writeHead(upstream.status)
    if (upstream.body === null) {
      res.end()
      return
    }
    const reader = upstream.body.getReader()
    for (;;) {
      const chunk = await reader.read()
      if (chunk.done) break
      if (!res.write(chunk.value)) {
        await new Promise<void>((resolve) => { res.once('drain', resolve) })
      }
    }
    res.end()
  } finally {
    req.off('aborted', abort)
    res.off('close', abort)
  }
}

/**
 * Register one prefix route under the owning plugin fiber.
 * @param ctx - Owning plugin context.
 * @param webServer - Injected loopback WebServer.
 * @param path - Absolute route prefix.
 * @param handler - Request handler for the prefix.
 */
export function registerPrefixRoute(
  ctx: Context,
  webServer: WebServer,
  path: string,
  handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>,
): void {
  ctx.effect(
    () => webServer.register({ kind: 'prefix', path, handler }),
    `agentknight gateway route ${path}`,
  )
}
