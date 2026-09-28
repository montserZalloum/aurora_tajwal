import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { externalAgent, seedExternalRepFixture } from '../fixtures/p1/index.js'
import { createTestApp, type TestApp } from '../support/app.js'
import { registerMatrixShard } from './matrix-runner.js'

registerMatrixShard('billing')

// ------------------------------------------------- the external realm over the wire
//
// gate.md:36 requires more than `can()` returning false: «the `external` realm gets 403
// on every `/billing/*`, `/invoices/*`, `/quotations/*`, `/profitability*` route». The
// realm check in `can()` is only half of it — the other half is that a real external
// SESSION, driven over HTTP through the real guard chain, is refused. `support/app.ts`'s
// `as()` opens a STAFF session (its own comment), so the probe uses
// `seedExternalRepFixture` + `externalAgent` (`fixtures/p1/index.ts`), which is the only
// correct way to carry an external session (PRD §7.3's realm law is checked on the
// session before roles are consulted).
//
// TODAY NO BILLING CONTROLLER EXISTS (T07–T12 register them), so every one of these
// answers 404 and this block is red by design. That is the RIGHT red: the case fails by
// name of the task that owes the route, not by asserting today's 404 as if it were the
// contract. When T07–T12 land, a 403 is the only acceptable answer.
const BILLING_ROUTE_PREFIXES = ['billing', 'invoices', 'quotations', 'profitability'] as const

type RouteProbe = { method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'; path: string }

const EXTERNAL_REALM_ROUTES: readonly RouteProbe[] = [
  // /billing/*
  { method: 'GET', path: '/api/billing/lines' },
  { method: 'GET', path: '/api/billing/lines/LINE-1' },
  { method: 'GET', path: '/api/billing/sheet?contract=CC-1&period=2026-07' },
  { method: 'GET', path: '/api/billing/sheet/source?contract=CC-1&period=2026-07' },
  { method: 'PUT', path: '/api/billing/lines/LINE-1/billable' },
  { method: 'PUT', path: '/api/billing/lines/LINE-1/title-override' },
  { method: 'POST', path: '/api/billing/runs' },
  { method: 'GET', path: '/api/billing/runs/RUN-1' },
  { method: 'GET', path: '/api/billing/corrections' },
  { method: 'POST', path: '/api/billing/corrections/COR-1/choose' },
  { method: 'POST', path: '/api/billing/reconciliation/classify' },
  // /invoices/*
  { method: 'POST', path: '/api/invoices/preview' },
  { method: 'POST', path: '/api/invoices' },
  { method: 'GET', path: '/api/invoices' },
  { method: 'GET', path: '/api/invoices/INV-1' },
  { method: 'GET', path: '/api/invoices/INV-1/preview.html' },
  { method: 'POST', path: '/api/invoices/INV-1/regenerate' },
  { method: 'POST', path: '/api/invoices/INV-1/issue' },
  { method: 'POST', path: '/api/invoices/INV-1/cancel' },
  { method: 'POST', path: '/api/invoices/INV-1/supersede' },
  { method: 'POST', path: '/api/invoices/INV-1/supersede/approve' },
  { method: 'POST', path: '/api/invoices/INV-1/supersede/reject' },
  { method: 'POST', path: '/api/invoices/INV-1/credit-notes' },
  // /quotations/*
  { method: 'GET', path: '/api/quotations' },
  { method: 'GET', path: '/api/quotations/QUO-1' },
  { method: 'POST', path: '/api/quotations' },
  { method: 'POST', path: '/api/quotations/QUO-1/accept/preview' },
  { method: 'POST', path: '/api/quotations/QUO-1/accept' },
  // /profitability*
  { method: 'GET', path: '/api/profitability?scope_kind=client&scope_ref=CL-1&from=2026-07&to=2026-07' },
  { method: 'POST', path: '/api/profitability/compute' },
]

describe('the external realm gets 403 on every billing route (gate.md:36)', () => {
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  it('pins the four route families the gate row names and nothing outside them', () => {
    for (const route of EXTERNAL_REALM_ROUTES) {
      const pathOnly = route.path.split('?')[0] ?? ''
      const module = pathOnly.replace(/^\/api\//, '').split('/')[0] ?? ''
      expect(BILLING_ROUTE_PREFIXES, `${route.path} is outside the gate's four families`).toContain(
        module,
      )
    }
  })

  it.each(EXTERNAL_REALM_ROUTES)(
    '$method $path → 403 for an external-realm session',
    async ({ method, path }) => {
      const rep = await seedExternalRepFixture()
      const agent = await externalAgent(app, rep)
      const response = await agent[method.toLowerCase() as 'get' | 'post' | 'put' | 'patch' | 'delete'](
        path,
      )

      if (response.status === 404 || response.status === 501 || response.status === 502) {
        throw new Error(
          `no billing controller answers ${method} ${path} (${response.status}) — P7-T07…T12 owe ` +
            `these routes; gate.md:36's external-realm 403 cannot be reached until they land.`,
        )
      }
      expect(
        response.status,
        `${method} ${path} must answer 403 for an external-realm session (gate.md:36), not ${response.status}`,
      ).toBe(403)
    },
  )
})
