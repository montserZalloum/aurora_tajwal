import { ulid } from 'ulid'

/**
 * The typed API client (spec §5, CONVENTIONS §4 and §6).
 *
 * Three rules this file exists to keep, because breaking them quietly is worse
 * than breaking them loudly:
 *
 *   Idempotency-Key on every non-GET. Two deliberate submissions are two
 *   intentions and must get two keys; a caller may pass a fixed key so a RETRY
 *   is a retry, not a new intention (offline replay in phase 3 depends on this).
 *
 *   Money stays a string. The API sends "576.9230"; this file never calls
 *   `Number()` or `parseFloat()` on a response body — it hands the JSON back
 *   exactly as it arrived and lets the caller's contracts-derived formatter
 *   render it (INV-5).
 *
 *   Every failure — including a non-JSON proxy error page — becomes a typed
 *   `ApiError` carrying `code`, the Arabic message and `traceId`, never an
 *   unhandled rejection three components deep.
 */

const BASE_URL = '/api'

/** The envelope every failure arrives as (`packages/contracts/src/errors.ts`). */
type ErrorEnvelopeLike = {
  code?: unknown
  message_ar?: unknown
  message_en?: unknown
  details?: unknown
  trace_id?: unknown
}

function isErrorEnvelope(value: unknown): value is ErrorEnvelopeLike {
  return typeof value === 'object' && value !== null && 'code' in value
}

export class ApiError extends Error {
  /** HTTP status. `0` means the request never reached the server (offline, DNS, CORS). */
  readonly status: number
  readonly code: string
  readonly messageAr: string
  readonly messageEn: string
  readonly details: Record<string, unknown>
  readonly traceId?: string
  /** `true` for a 401 — the caller has no valid session, not merely no permission. */
  readonly isUnauthenticated: boolean

  constructor(args: {
    status: number
    code: string
    messageAr: string
    messageEn: string
    details?: Record<string, unknown>
    traceId?: string
  }) {
    super(args.messageEn || args.messageAr || `request failed with status ${args.status}`)
    this.name = 'ApiError'
    this.status = args.status
    this.code = args.code
    this.messageAr = args.messageAr
    this.messageEn = args.messageEn
    this.details = args.details ?? {}
    this.traceId = args.traceId
    this.isUnauthenticated = args.status === 401
  }
}

export type RequestOptions = {
  /**
   * Fixes the Idempotency-Key instead of minting a fresh ULID — pass this only
   * when re-sending the exact same intention (a retry after a timeout, offline
   * outbox replay). A new user action always gets a new key.
   */
  idempotencyKey?: string
  signal?: AbortSignal
}

/**
 * A failed response as the one typed `ApiError`, whatever it actually contained. Shared
 * by the JSON path and the file path below: a 403 on a document download is the same
 * refusal, in the same envelope, as a 403 on the list that named it, and a second
 * hand-rolled translation here is how the two come to disagree about which field carries
 * the Arabic message.
 */
function errorFrom(response: Response, parsed: unknown): ApiError {
  const envelope = isErrorEnvelope(parsed) ? parsed : undefined
  return new ApiError({
    status: response.status,
    code: typeof envelope?.code === 'string' ? envelope.code : `HttpError${response.status}`,
    messageAr: typeof envelope?.message_ar === 'string' ? envelope.message_ar : '',
    messageEn:
      typeof envelope?.message_en === 'string'
        ? envelope.message_en
        : response.statusText || 'request failed',
    details:
      typeof envelope?.details === 'object' && envelope?.details !== null
        ? (envelope.details as Record<string, unknown>)
        : undefined,
    traceId: typeof envelope?.trace_id === 'string' ? envelope.trace_id : undefined,
  })
}

async function request<T>(
  method: string,
  path: string,
  body: unknown,
  opts: RequestOptions = {},
): Promise<T> {
  const headers: Record<string, string> = {}
  const init: RequestInit = {
    method,
    credentials: 'include',
    headers,
    signal: opts.signal,
  }

  if (body instanceof FormData) {
    // A multipart body (T-5's file upload): NO content-type header — only the browser's own
    // fetch knows the boundary it generates for this exact FormData.
    init.body = body
  } else if (body !== undefined) {
    headers['content-type'] = 'application/json'
    init.body = JSON.stringify(body)
  }

  // CONVENTIONS §4: every mutating endpoint accepts (and needs) one.
  if (method !== 'GET') {
    headers['Idempotency-Key'] = opts.idempotencyKey ?? ulid()
  }

  let response: Response
  try {
    response = await fetch(`${BASE_URL}${path}`, init)
  } catch {
    // The network never produced a response at all — a proxy down, offline, CORS.
    throw new ApiError({
      status: 0,
      code: 'NetworkError',
      messageAr: 'تعذّر الاتصال بالخادم',
      messageEn: 'the network request failed before a response arrived',
    })
  }

  const raw = await response.text()
  let parsed: unknown
  try {
    parsed = raw ? JSON.parse(raw) : undefined
  } catch {
    // A proxy 502 or an nginx error page is HTML, not the envelope. That is not
    // an unhandled parse failure — it is still just a failed request.
    parsed = undefined
  }

  if (!response.ok) throw errorFrom(response, parsed)

  // Money crosses the wire as a string and is handed back untouched — no
  // Number()/parseFloat() ever runs over a response body in this file.
  return parsed as T
}

/** `POST` with a `FormData` body — `request()` sends it without a content-type header (above). */
function requestMultipart<T>(path: string, form: FormData, opts: RequestOptions = {}): Promise<T> {
  return request<T>('POST', path, form, opts)
}

/** What a download came back as: the bytes, and what the server said to call them. */
export type DownloadedFile = {
  blob: Blob
  /** From `Content-Disposition`; `null` when the server named nothing. */
  fileName: string | null
  contentType: string
}

/**
 * `Content-Disposition` → a file name.
 *
 * `filename*=` (RFC 5987) is read FIRST and `filename="…"` only as the fallback, which is
 * the order RFC 6266 §4.3 fixes and not a preference: most of this system's documents are
 * named in Arabic, the quoted form is ASCII, and a reader that took the fallback would
 * save «جواز السفر.pdf» as whatever survived the transliteration — or as `document`.
 */
function fileNameFrom(disposition: string | null): string | null {
  if (!disposition) return null
  const extended = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(disposition)?.[1]
  if (extended) {
    try {
      return decodeURIComponent(extended.trim())
    } catch {
      // A malformed percent-escape is not a reason to fail a download that arrived.
    }
  }
  return /filename\s*=\s*"([^"]*)"/i.exec(disposition)?.[1]?.trim() || null
}

/**
 * `GET` for BYTES — a document scan, not a JSON row.
 *
 * Fetched rather than linked to with an `<a href>`, for two reasons that a plain link
 * cannot give: a refusal arrives as the typed `ApiError` the screen already knows how to
 * render, instead of the error envelope's raw JSON opening in a new browser tab; and the
 * request carries the same `credentials: 'include'` session every other call does, in one
 * place, rather than depending on a top-level navigation happening to send the cookie.
 */
async function requestFile(path: string, opts: RequestOptions = {}): Promise<DownloadedFile> {
  let response: Response
  try {
    response = await fetch(`${BASE_URL}${path}`, {
      method: 'GET',
      credentials: 'include',
      signal: opts.signal,
    })
  } catch {
    throw new ApiError({
      status: 0,
      code: 'NetworkError',
      messageAr: 'تعذّر الاتصال بالخادم',
      messageEn: 'the network request failed before a response arrived',
    })
  }

  if (!response.ok) {
    // The failure is JSON even when the success would not have been.
    const raw = await response.text()
    let parsed: unknown
    try {
      parsed = raw ? JSON.parse(raw) : undefined
    } catch {
      parsed = undefined
    }
    throw errorFrom(response, parsed)
  }

  const blob = await response.blob()
  return {
    blob,
    fileName: fileNameFrom(response.headers.get('content-disposition')),
    contentType: response.headers.get('content-type') ?? blob.type,
  }
}

export const api = {
  get: <T>(path: string, opts?: RequestOptions) => request<T>('GET', path, undefined, opts),
  post: <T>(path: string, body?: unknown, opts?: RequestOptions) =>
    request<T>('POST', path, body, opts),
  put: <T>(path: string, body?: unknown, opts?: RequestOptions) =>
    request<T>('PUT', path, body, opts),
  patch: <T>(path: string, body?: unknown, opts?: RequestOptions) =>
    request<T>('PATCH', path, body, opts),
  delete: <T>(path: string, opts?: RequestOptions) => request<T>('DELETE', path, undefined, opts),
  postMultipart: <T>(path: string, form: FormData, opts?: RequestOptions) =>
    requestMultipart<T>(path, form, opts),
  /** Bytes, not JSON — see `requestFile`. Named so `gates/p1/wired-routes-exist` sees it. */
  getFile: (path: string, opts?: RequestOptions) => requestFile(path, opts),
}
