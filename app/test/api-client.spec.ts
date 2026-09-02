import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api, ApiError } from '../src/api/client'

/**
 * The typed API client (spec §5, CONVENTIONS §4 and §6).
 *
 * Everything the client does is a promise the server relies on. Three of them
 * matter enough to be tested rather than reviewed:
 *
 *   Idempotency-Key on every non-GET. Offline replay in phase 3 is a field
 *   supervisor's phone re-sending a week of captures; without a key on every write
 *   the second send doubles the week.
 *
 *   Money stays a string. The API sends "576.9230"; the moment the client parses it
 *   into a number to "make it easier to format", INV-5 is over on the browser side
 *   and nobody will notice until a total is off by a fraction.
 *
 *   The error envelope arrives as a typed ApiError carrying trace_id. "Why this
 *   number?" is unanswerable a month later without the trace id that produced it.
 *
 * Written red in P0-T04; made green by P0-T11.
 */

/**
 * A response FACTORY, not a response. A body stream can be consumed once, and a real
 * `fetch` hands back a fresh object per call — a mock that resolves one shared
 * Response would make the client look broken on its second request, or push it into
 * cloning every response to work around a test artefact.
 */
const okJson = (body: unknown, init: ResponseInit = {}) =>
  () =>
    new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'content-type': 'application/json' },
      ...init,
    })

let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function lastCall(): [string, RequestInit] {
  const call = fetchMock.mock.calls.at(-1)
  if (!call) throw new Error('fetch was never called')
  return [String(call[0]), (call[1] ?? {}) as RequestInit]
}

function headerOf(init: RequestInit, name: string): string | undefined {
  const headers = new Headers(init.headers as HeadersInit | undefined)
  return headers.get(name) ?? undefined
}

describe('the client speaks the API conventions', () => {
  it('sends every request under /api with credentials', async () => {
    fetchMock.mockImplementation(okJson({ rows: [], total_row_count: 0 }))
    await api.get('/rule-sets')
    const [url, init] = lastCall()
    expect(url).toBe('/api/rule-sets')
    expect(init.credentials).toBe('include')
  })

  it('puts an Idempotency-Key on every non-GET, and a different one each time', async () => {
    fetchMock.mockImplementation(okJson({ id: 'x' }))
    await api.post('/rule-sets/abc/fork', {})
    const first = headerOf(lastCall()[1], 'Idempotency-Key')
    await api.post('/rule-sets/abc/fork', {})
    const second = headerOf(lastCall()[1], 'Idempotency-Key')

    expect(first, 'a write without a key can be replayed into a duplicate').toBeTruthy()
    expect(second).toBeTruthy()
    // Two deliberate submissions are two intentions. Reusing one key would make the
    // second a silent no-op returning the first one's response.
    expect(first).not.toBe(second)
  })

  it('does not put an Idempotency-Key on a GET', async () => {
    fetchMock.mockImplementation(okJson({ rows: [], total_row_count: 0 }))
    await api.get('/rule-sets')
    expect(headerOf(lastCall()[1], 'Idempotency-Key')).toBeUndefined()
  })

  it('lets a caller pass its own key, so a retry is a retry and not a new intention', async () => {
    fetchMock.mockImplementation(okJson({ id: 'x' }))
    await api.post('/rule-sets/abc/fork', {}, { idempotencyKey: 'fixed-key-01' })
    expect(headerOf(lastCall()[1], 'Idempotency-Key')).toBe('fixed-key-01')
  })

  it('keeps money as the string the server sent', async () => {
    fetchMock.mockImplementation(
      okJson({ rows: [{ amount: '576.9230', net: '576.92' }], total_row_count: 1 }),
    )
    const body = await api.get<{ rows: Array<{ amount: string; net: string }> }>('/dry-run')
    expect(body.rows[0]?.amount).toBe('576.9230')
    expect(typeof body.rows[0]?.amount).toBe('string')
    expect(typeof body.rows[0]?.net).toBe('string')
  })
})

describe('the client surfaces the error envelope', () => {
  it('throws a typed ApiError carrying the code, the Arabic message and the trace id', async () => {
    fetchMock.mockImplementation(
      okJson(
        {
          code: 'AmbiguousRuleResolution',
          message_ar: 'قاعدتان متساويتان في النطاق والأولوية',
          message_en: 'two rules tie on (scope_level, priority)',
          details: { rules: ['01RULEA', '01RULEB'] },
          trace_id: '01TRACE0000000000000000001',
        },
        { status: 409 },
      ),
    )

    const thrown = await api.get('/rule-sets/abc').then(
      () => undefined,
      (error: unknown) => error,
    )

    expect(thrown).toBeInstanceOf(ApiError)
    const error = thrown as ApiError
    expect(error.status).toBe(409)
    expect(error.code).toBe('AmbiguousRuleResolution')
    expect(error.messageAr).toContain('قاعدتان')
    expect(error.details.rules).toEqual(['01RULEA', '01RULEB'])
    // Without this the user can be told "something conflicted" and nothing more.
    expect(error.traceId).toBe('01TRACE0000000000000000001')
  })

  it('still produces an ApiError when the body is not the envelope', async () => {
    // A proxy 502 or an nginx error page is not JSON. The client must not turn that
    // into an unhandled parse failure three components deep.
    fetchMock.mockImplementation(() => new Response('<html>502</html>', { status: 502 }))
    const thrown = await api.get('/rule-sets').then(
      () => undefined,
      (error: unknown) => error,
    )
    expect(thrown).toBeInstanceOf(ApiError)
    expect((thrown as ApiError).status).toBe(502)
  })

  it('signals an expired session rather than throwing an anonymous 401', async () => {
    fetchMock.mockImplementation(
      okJson({ code: 'SessionInvalid', message_ar: '', message_en: '' }, { status: 401 }),
    )
    const thrown = await api.get('/auth/me').then(
      () => undefined,
      (error: unknown) => error,
    )
    expect(thrown).toBeInstanceOf(ApiError)
    expect((thrown as ApiError).status).toBe(401)
    expect((thrown as ApiError).isUnauthenticated).toBe(true)
  })
})
