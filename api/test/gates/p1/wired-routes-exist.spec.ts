import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * EVERY ROUTE THE WIRED SCREENS CALL EXISTS ON THE SERVER.
 *
 * This spec is the sixth answer to the failure this repository keeps producing, and it is
 * the one that catches the shape at the seam. The others were: a rule-set guard present,
 * green and dead; a BR-3-invalid default in the shipped template; `can()` matrix-tested
 * 1,196 ways and called by no controller; `ContractCohortSource` written, tested and wired
 * to nothing; auth endpoints that did not exist at all behind 826 passing tests. That last
 * one was found by starting the server and trying.
 *
 * Wave 3 produced the same thing in miniature, four times over, and every one of them was
 * invisible to a green suite. `app/test/pages/*.spec.tsx` stub `fetch`, which is right —
 * they are about what the SCREEN does with an answer — but it means a screen can be
 * perfectly wired to a route the API does not serve and 22 files and 511 tests will say so
 * is well. `GET /roles`, the widened `GET /users`, `GET /persons/{id}/financial-account`
 * and `POST /lookups/allowance-types` with `kind: 'deduction'` were all in exactly that
 * state when the wiring lanes reported (P1-FIX-17 … 21). Three of the four were found
 * because a lane said so in its report; nothing in the build would have.
 *
 * So: the client modules are READ AS TEXT, every path they call is extracted, and each one
 * is matched against the REAL Nest router — the same `AppModule`, through the same
 * `configureApp`, that `main.ts` boots. A path with no route fails here, by name, on the
 * commit that introduces it.
 *
 * What it deliberately does NOT do is issue requests. A 404 from a real request is
 * ambiguous — «no such route» and «no such person» wear the same status — and a test that
 * cannot tell those apart would go green the day the route disappeared and the fixture did
 * too. The router table is unambiguous.
 *
 * Two honest limits, stated so nobody reads more into a green than is there. It proves the
 * PATH resolves and the METHOD is served; it does not prove the response SHAPE matches
 * what the hook's type says (`e06.spec.tsx` and the controller hold that between them, and
 * `financial-account`'s doc comment says which one moves if they diverge). And it only sees
 * calls written as literals or plain template strings — a path assembled from a variable
 * would be missed, which is why `EXTRACTED_AT_LEAST` fails if the scan stops finding
 * things.
 */

const API_CLIENT_DIR = fileURLToPath(new URL('../../../../app/src/api', import.meta.url))

/** Below this, the scan has broken rather than the client having got smaller. */
const EXTRACTED_AT_LEAST = 40

/**
 * `api.get<T>('/persons')`, `api.post(`/persons/${id}/contracts`, …)`, and the `postMultipart`
 * / `postForm` variants the multipart uploads use. The method is captured because
 * `GET /users` and `POST /users/invite` are different questions about the same noun.
 *
 * `getFile` is listed BEFORE `get` and folded onto it below. It is the client's byte
 * reader (`app/src/api/client.ts`) — a document scan is a `GET` like any other — and
 * leaving it out would have made the one route in this application that serves bytes the
 * one route nothing here checks exists.
 */
const CALL = /\b(?:api|client)\.(getFile|get|post|put|patch|del|delete)\b\s*(?:<[^>]*>)?\s*\(\s*(['"`])([^'"`]+)\2/g
const MULTIPART = /\b(?:postMultipart|postForm)\s*(?:<[^>]*>)?\s*\(\s*(['"`])([^'"`]+)\1/g

type Call = { method: string; path: string; file: string }

/**
 * `/persons/${personId}/documents` → `/persons/:x/documents`. The interpolation is a path
 * PARAMETER wherever it sits between slashes; a template that interpolates part of a
 * segment (a query string, say) keeps the rest and is cut at the first `?`.
 */
function normalise(raw: string): string {
  let withoutQuery = raw.split('?')[0] ?? raw

  // API hooks append query strings through these template interpolations. The
  // call matcher intentionally stops at nested template literals, so remove
  // the query interpolation before converting path parameters to :x. This
  // keeps `/people/${id}${qs({...}, page)}` as `/people/:x` rather than
  // inventing a route segment from the query builder's source.
  const queryInterpolation = withoutQuery.search(/\$\{\s*(?:qs|pageParams|query|queryString|search)\b/)
  if (queryInterpolation >= 0) {
    withoutQuery = withoutQuery.slice(0, queryInterpolation)
  }

  return withoutQuery
    // An interpolation the CALL regex cut open at a NESTED backtick — `/devices${query ?
    // `?${query}` : ''}` reaches here as `/devices${query ` — is a query-string tail, not a
    // path segment: dropped, the way a `?` tail is dropped above (P3-T32 found three such
    // client lines reported as unserved routes that the router did serve).
    .replace(/\$\{[^}]*$/, '')
    .replaceAll(/\$\{[^}]*\}/g, ':x')
    .replaceAll(/\/{2,}/g, '/')
    .replace(/\/$/, '')
}

function clientFiles(): string[] {
  return readdirSync(API_CLIENT_DIR)
    .filter((name) => name.endsWith('.ts') && !name.endsWith('.spec.ts'))
    .map((name) => `${API_CLIENT_DIR}/${name}`)
}

function callsIn(file: string): Call[] {
  const source = readFileSync(file, 'utf8')
  const name = file.split('/').pop() ?? file
  const found: Call[] = []
  for (const match of source.matchAll(CALL)) {
    const alias = match[1] as string
    const verb = alias === 'del' ? 'delete' : alias === 'getFile' ? 'get' : alias
    found.push({ method: verb, path: normalise(match[3] as string), file: name })
  }
  for (const match of source.matchAll(MULTIPART)) {
    found.push({ method: 'post', path: normalise(match[2] as string), file: name })
  }
  return found
}

type Route = { method: string; segments: string[] }

/** The Express layer stack behind the initialised Nest app — the routes that really exist. */
function registeredRoutes(app: TestApp): Route[] {
  const instance = app.nest.getHttpAdapter().getInstance() as unknown as Record<string, unknown>
  const router = (instance['router'] ?? instance['_router']) as { stack?: unknown[] } | undefined
  const stack = (router?.stack ?? []) as Array<Record<string, unknown>>
  const routes: Route[] = []
  for (const layer of stack) {
    const route = layer['route'] as { path?: unknown; methods?: Record<string, boolean> } | undefined
    if (!route || typeof route.path !== 'string') continue
    for (const [method, on] of Object.entries(route.methods ?? {})) {
      if (on) routes.push({ method, segments: segmentsOf(route.path) })
    }
  }
  return routes
}

const segmentsOf = (path: string): string[] => path.replace(/^\/|\/$/g, '').split('/')

/** A registered `:param` segment matches any single segment; everything else is literal. */
function matches(route: Route, method: string, segments: string[]): boolean {
  if (route.method !== method) return false
  if (route.segments.length !== segments.length) return false
  return route.segments.every(
    (segment, index) => segment.startsWith(':') || segment === segments[index],
  )
}

describe('P1 · every route the wired screens call is served by the real router', () => {
  let app: TestApp
  let routes: Route[]

  beforeAll(async () => {
    app = await createTestApp()
    routes = registeredRoutes(app)
  })

  afterAll(async () => {
    await app.close()
  })

  it('reads the client modules and the router, and finds both', () => {
    // The anti-tautology guard, first, because every assertion below is vacuous without
    // it: a scan that has stopped seeing calls reports no offenders forever, and a router
    // read that returns nothing would agree with it.
    const files = clientFiles()
    expect(files.length, 'app/src/api holds no client modules').toBeGreaterThanOrEqual(6)

    const calls = files.flatMap(callsIn)
    expect(
      calls.length,
      `the extractor found only ${calls.length} API calls across ${files.length} modules; ` +
        'either the client shrank or the pattern stopped matching how it is written',
    ).toBeGreaterThanOrEqual(EXTRACTED_AT_LEAST)

    expect(routes.length, 'the Nest router registered no routes').toBeGreaterThan(50)
  })

  it('serves every path, at the method the client uses', () => {
    const calls = clientFiles().flatMap(callsIn)
    const missing = calls
      .filter((call) => {
        const segments = segmentsOf(`api${call.path.startsWith('/') ? '' : '/'}${call.path}`)
        return !routes.some((route) => matches(route, call.method, segments))
      })
      // One line per distinct (method, path); the same call from three hooks is one defect.
      .filter(
        (call, index, all) =>
          all.findIndex((other) => other.method === call.method && other.path === call.path) ===
          index,
      )
      .map((call) => `${call.method.toUpperCase()} /api${call.path}   (${call.file})`)
      .toSorted()

    expect(
      missing,
      'these paths are called by a wired screen and served by nothing. The screen is green ' +
        'in `app/test` because those specs stub fetch, and it 404s in the running app — ' +
        'which is the whole reason gate.md §3 walks the app instead of trusting the suite',
    ).toEqual([])
  })

  it('does not claim a route the client never calls is covered', () => {
    // The sabotage control, run every time rather than by hand once. A path that is
    // deliberately absent must be REPORTED as absent; if this comes back matched, the
    // matcher is accepting anything and the case above proves nothing.
    const nonsense = segmentsOf('api/persons/:x/a-route-nobody-serves')
    expect(routes.some((route) => matches(route, 'get', nonsense))).toBe(false)
  })
})
