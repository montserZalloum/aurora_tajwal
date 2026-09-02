import { ulid } from 'ulid'
import type { ScopeContext } from '../../kernel/iam/index.js'

/**
 * The request as the platform chain shapes it. Express's own types are not a
 * direct dependency of this workspace (pnpm keeps transitive ones hidden), so
 * the surface the chain actually uses is declared here instead.
 */
export type HttpRequest = {
  method: string
  originalUrl: string
  headers: Record<string, string | string[] | undefined>
  body?: unknown
  ip?: string
  signedCookies?: Record<string, string | false | undefined>
  /** Server-assigned in the request-context middleware. */
  requestId: string
  traceId: string
  /** Attached by the session guard (P0-T07's buildScopeContext). */
  scopeContext?: ScopeContext
}

/** The slice of the Express response the chain writes to. */
export type HttpResponse = {
  statusCode: number
  setHeader(name: string, value: string): void
  status(code: number): { json(body: unknown): void }
  /** Signed session cookie (PD-3) — set on login, cleared on logout. */
  cookie(name: string, value: string, options?: CookieOptions): void
  clearCookie(name: string, options?: CookieOptions): void
}

export type CookieOptions = {
  httpOnly?: boolean
  signed?: boolean
  secure?: boolean
  sameSite?: 'lax' | 'strict' | 'none'
  expires?: Date
  maxAge?: number
  path?: string
}

/**
 * Request-id and trace-id propagation (CONVENTIONS §4, spec §7). The request id
 * is honoured from the client (`X-Request-Id`) so a support call can name the
 * request it failed on; the trace id is minted here, always — it is the
 * server's own provenance, and every money-producing response carries it so
 * "why this number?" is answerable a month later. Both ride back as headers.
 */
export function requestContext(
  req: Partial<HttpRequest> & { headers: Record<string, string | string[] | undefined> },
  res: HttpResponse,
  next: () => void,
): void {
  const incoming = req.headers['x-request-id']
  const requestId = typeof incoming === 'string' && incoming.length > 0 ? incoming : ulid()
  req.requestId = requestId
  req.traceId = ulid()
  res.setHeader('x-request-id', requestId)
  res.setHeader('x-trace-id', req.traceId)
  next()
}
