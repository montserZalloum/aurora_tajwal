import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ClientRow, CommercialContractRow } from '@tajwal/contracts'
import A01Clients from '../../src/pages/admin/A01Clients'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'

/**
 * A-1 «العملاء والعقود التجارية» against the real API (spec §4 and §5).
 *
 * The screen is one idea: a commercial contract is NEVER edited once it has started.
 * A renewal or an effective-dated change is a NEW ROW with the same `(client_id, code)`,
 * linked by `supersedes_commercial_contract_id`, and the version timeline is a walk down
 * that chain (migration 0101, `kernel/org/index.ts`). July's invoice must still be
 * explicable by the contract version that was live in July, so an in-place `PUT` of a
 * started row is refused with a 409 `DatedRowStarted` rather than accepted quietly.
 *
 * This file automates gate.md §3 check 8's second half — *"A-1: create a successor
 * contract effective next month → the timeline shows both versions"* — and the parts of
 * §5's A-1 bullet a human would otherwise have to walk: `useClients()`,
 * `useCommercialContracts(clientId)`, the successor form opened with `effective_from`,
 * and the holiday-recognition and special-month faces rendered `ReadOnly` with a phase
 * hint. What is left for the gate is confirming it against a running server, not
 * discovering whether it works.
 *
 * The screen is approved UI (PD-6): it is wired in place, never rewritten. Today it
 * reads `CLIENTS`, `SITES`, `HOLIDAYS_2026`, `PRICE_LISTS` and `SPECIAL_MONTHS` from
 * `src/data`, plus its own module-level `CONTRACT_VERSIONS` — a version history
 * SYNTHESISED from a client's start date by an `i % 3` expression. Every assertion below
 * fails against that, and that is the point.
 *
 * Written red for the wiring lane (P1-T12); made green by `app/src/api/org.ts` +
 * `A01Clients.tsx`.
 *
 * Five choices worth stating once:
 *
 *   `fetch` is stubbed with `vi.stubGlobal`, not msw. tasks.md's T12 row suggests msw;
 *   msw is not installed, and `app/test/api-client.spec.ts`, `auth-boundary.spec.tsx`
 *   and the five p0 page specs already share a working fetch-stub pattern. One
 *   convention beats two. Each reply is built INSIDE the mock so every call gets a fresh
 *   `Response` — a body stream can be consumed once, and two components reading the same
 *   query must not make the second one look broken.
 *
 *   No `app/src/api/org.ts` is imported. That module does not exist yet — the wiring
 *   lane creates it — and importing it would break `pnpm typecheck`, which is part of
 *   the gate. A spec that cannot compile is not a red test, it is a broken build. So the
 *   PAGE is imported and `fetch` is stubbed underneath it.
 *
 *   Every payload is the shape the server really sends, taken from the landed code:
 *   `ClientRow` and `CommercialContractRow` are imported from `@tajwal/contracts` rather
 *   than retyped, `GET /clients` and `GET /clients/{id}/commercial-contracts` come back
 *   in the `{rows, total_row_count, totals}` envelope their controllers build
 *   (`client.controller.ts`), `POST /commercial-contracts/{id}/successor` returns the
 *   `ContractSuccession` PAIR the service returns, and the 409 is
 *   `commercial-contract.service.ts`'s envelope verbatim. A spec that passes against a
 *   shape the server never sends has proved nothing.
 *
 *   No case asks for a REASON on any of A-1's writes, and that is deliberate. §5.8's
 *   sensitive list («contract amendment») is about the EMPLOYMENT contract:
 *   `amendContractSchema` carries a mandatory `reason` and `identity.contract.amend` is
 *   in `SENSITIVE_PERMISSIONS` (`api/test/authz/matrix.ts`), while
 *   `commercialContractSuccessorSchema` has no reason field and
 *   `org.commercial_contract.update` is not in that list. `ClientController.archive`
 *   says the same thing in a comment. Asserting a reason prompt here would send the
 *   wiring lane to build a field the Zod schema strips and the audit row never stores.
 *
 *   The dates are computed from the clock, not written down. "Effective next month" is
 *   the gate's own wording and `update()` compares `valid_from` against `today()` in
 *   Asia/Amman, so a fixture with a hard-coded 2026 date would stop meaning "started"
 *   the year after somebody reads it.
 *
 * New surface this file names (the prototype has no successor form, no in-place contract
 * edit and no archive action, so these accessible names are part of the specification):
 * «عقد جديد» creates a contract, «تعديل العقد» edits one in place, «عقد خلف» opens the
 * successor form — «خلف» is the service's own word, from the Arabic message it answers a
 * started edit with — «أرشفة» archives a client and «عميل جديد» creates one. Inside the
 * forms: «ساري اعتباراً من» is the successor's `effective_from`, «حتى تاريخ» the
 * `valid_to`, and the two flags keep the labels the approved layout already gives them.
 * Everything else is queried by text a user would look for.
 *
 * `PUT /api/clients/{id}` is stubbed but not asserted: §5's A-1 bullet and gate.md §3.8
 * are both about the contract chain, and no gate item walks a client-record edit. The
 * route is there so a wiring that uses it is not answered with a 501.
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const A1 = screenDef('A-1')

// ── dates ───────────────────────────────────────────────────────────────────
//
// `CommercialContractService.update()` refuses in place when `valid_from <= today()`,
// so "started" and "not started yet" are positions relative to the clock, not literals.
// The fixture therefore hangs off the wall calendar: one version that began a year ago
// and closed at the start of THIS month, the version that took over and is live now,
// and — for the one contract the UI may still edit in place — a contract that does not
// begin until NEXT month.

const pad = (n: number) => String(n).padStart(2, '0')
const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

const NOW = new Date()
const LAST_YEAR = iso(new Date(NOW.getFullYear() - 1, NOW.getMonth(), 1))
const MONTH_START = iso(new Date(NOW.getFullYear(), NOW.getMonth(), 1))
const NEXT_MONTH_START = iso(new Date(NOW.getFullYear(), NOW.getMonth() + 1, 1))

/**
 * dd/MM/yyyy — what `fmtDate` renders. Written out here rather than imported from
 * `src/lib/format` so the expectation is stated independently of the formatter it is
 * checking; a spec that formats its expectation with the code under test agrees with
 * itself no matter what either of them does.
 */
const displayed = (isoDate: string) => {
  const [year, month, day] = isoDate.split('-')
  return `${day}/${month}/${year}`
}

// ── the fixture ─────────────────────────────────────────────────────────────

const CEMENTRA_ID = '01JCLIENT0000000000000CL1'
const JPMC_ID = '01JCLIENT0000000000000CL2'
const POTASH_ID = '01JCLIENT0000000000000CL8'

const CEM_V1 = '01JCONTRACT00000000CEM001'
const CEM_V2 = '01JCONTRACT00000000CEM002'
const CEM_V3 = '01JCONTRACT00000000CEM003'
const JPMC_C1 = '01JCONTRACT0000000JPMC001'
const POTASH_C1 = '01JCONTRACT000000POTASH01'

const PL_2025 = '01JPRICELIST000000CEM2025'
const PL_2026 = '01JPRICELIST000000CEM2026'
const TPL_CEM = '01JTEMPLATE0000000CEM0001'

const CEMENTRA_NAME = 'شركة مصانع الإسمنت — سمنترا'
const POTASH_NAME = 'شركة البوتاس العربية'

/**
 * Rows of `GET /api/clients`, exactly as `ClientController.list` returns them —
 * snake_case, straight off the table, `archived_at` rather than a delete (INV-10).
 *
 * The fixture deliberately differs from `packages/seed-data`'s `CLIENTS` in both
 * directions, the way a16's tag fixture does: it ADDS «شركة البوتاس العربية», which the
 * prototype has never heard of, and DROPS «العطارات للطاقة» and «مصانع التضامن», which
 * it has. A screen still reading the module-level array cannot satisfy both.
 */
const CEMENTRA: ClientRow = {
  id: CEMENTRA_ID,
  legal_entity_id: 'TAJWAL',
  code: 'CL-01',
  name_ar: CEMENTRA_NAME,
  name_en: 'Cementra Cement',
  tags: ['عميل استراتيجي'],
  status: 'active',
  archived_at: null,
  created_by: 'seed',
  created_at: '2026-01-04T07:00:00.000Z',
}

const JPMC: ClientRow = {
  ...CEMENTRA,
  id: JPMC_ID,
  code: 'CL-02',
  name_ar: 'شركة مناجم الفوسفات الأردنية',
  name_en: 'JPMC',
  tags: [],
  status: 'renewing',
}

const POTASH: ClientRow = {
  ...CEMENTRA,
  id: POTASH_ID,
  code: 'CL-08',
  name_ar: POTASH_NAME,
  name_en: 'Arab Potash',
  tags: [],
  status: 'active',
  created_at: '2026-08-19T06:15:00.000Z',
}

const CLIENT_ROWS = [CEMENTRA, JPMC, POTASH]

/** In `CLIENTS` and not in the server's answer — the fallback detector. */
const PROTOTYPE_ONLY_CLIENTS = ['العطارات للطاقة', 'مصانع التضامن']

/**
 * Cementra's contract chain: ONE code, TWO rows. The renewal that took effect at the
 * start of this month is not an edit of the 2025 row — it is a successor, and the two
 * meet at a single date because the period is half-open `[from, to)`: `CEM_V1` closes ON
 * `MONTH_START` and `CEM_V2` opens ON it, so there is no day both are live and no day
 * neither is (PD-23, migration 0101's `EXCLUDE USING gist`).
 *
 * The two versions differ in the fields A-1 shows, so a screen that renders the wrong
 * row of the chain says something false rather than something vague:
 * `special_month_billing_face` moved value → ratio, the client-approval station was
 * switched on, and the re-verification cadence tightened from 90 days to 30 (§5.8's
 * "per contract").
 */
const CEMENTRA_V1: CommercialContractRow = {
  id: CEM_V1,
  legal_entity_id: 'TAJWAL',
  client_id: CEMENTRA_ID,
  code: 'CNT-2026-011',
  valid_from: LAST_YEAR,
  valid_to: MONTH_START,
  price_list_id: PL_2025,
  invoice_template_id: TPL_CEM,
  // Phase 2 writes this (BR-22, FR-FRI-11). Null everywhere in phase 1, which is why
  // A-1 renders the holiday face read-only rather than pretending to own it.
  holiday_recognition_policy_id: null,
  special_month_billing_face: 'value',
  billable_default: true,
  client_approval_enabled: false,
  external_reverify_days: 90,
  supersedes_commercial_contract_id: null,
  quotation_id: null,
  correction_policy: null,
  status: 'active',
  created_by: 'seed',
  created_at: '2026-01-04T07:00:01.000Z',
}

const CEMENTRA_V2: CommercialContractRow = {
  ...CEMENTRA_V1,
  id: CEM_V2,
  valid_from: MONTH_START,
  valid_to: null,
  price_list_id: PL_2026,
  special_month_billing_face: 'ratio',
  client_approval_enabled: true,
  external_reverify_days: 30,
  supersedes_commercial_contract_id: CEM_V1,
  correction_policy: 'credit_note',
  created_at: `${MONTH_START}T05:00:00.000Z`,
}

const JPMC_CONTRACT: CommercialContractRow = {
  ...CEMENTRA_V1,
  id: JPMC_C1,
  client_id: JPMC_ID,
  code: 'CNT-2025-204',
  valid_from: LAST_YEAR,
  valid_to: null,
  special_month_billing_face: 'value',
  status: 'renewing',
}

/**
 * The one contract on this screen the API will still accept an in-place `PUT` for: it
 * does not begin until next month, so `valid_from <= today()` is false and the row is
 * not yet part of anybody's invoice history. `status` is `renewing` on purpose — see the
 * full-replacement case below.
 */
const POTASH_CONTRACT: CommercialContractRow = {
  ...CEMENTRA_V1,
  id: POTASH_C1,
  client_id: POTASH_ID,
  code: 'CNT-2027-002',
  valid_from: NEXT_MONTH_START,
  valid_to: null,
  price_list_id: null,
  invoice_template_id: null,
  billable_default: true,
  client_approval_enabled: false,
  status: 'renewing',
  created_at: '2026-08-19T06:20:00.000Z',
}

const SEEDED_CHAINS: Record<string, CommercialContractRow[]> = {
  [CEMENTRA_ID]: [CEMENTRA_V1, CEMENTRA_V2],
  [JPMC_ID]: [JPMC_CONTRACT],
  [POTASH_ID]: [POTASH_CONTRACT],
}

/** The list envelope every list endpoint returns (CONVENTIONS §4, `ListResponse`). */
const listOf = <T,>(rows: readonly T[]) => ({
  rows,
  // `ClientController.list` and `commercialContracts` both take the length of the
  // filtered set: neither org list is paged (kernel/org/index.ts — "clients, sites and
  // the departments of one site are counted in dozens"). So this fixture cannot make
  // `total_row_count` differ from `rows.length` without inventing an API. What INV-9
  // still buys on this screen is asserted below: the number the footer states is the
  // one the SERVER computed over the filtered set, not one the browser counted off a
  // list it filtered itself.
  total_row_count: rows.length,
  totals: {},
})

/** `commercial-contract.service.ts`'s refusal, envelope and Arabic message verbatim. */
const datedRowStarted = (id: string, validFrom: string) => ({
  code: 'DatedRowStarted',
  message_ar: `العقد ${id} بدأ سريانه بالفعل — استخدم عقداً خلفاً بدلاً من التعديل المباشر`,
  message_en:
    `commercial contract ${id} has already started (valid_from ${validFrom}); ` +
    'amend it with a successor rather than an in-place edit',
  details: { commercial_contract_id: id, valid_from: validFrom },
  trace_id: '01JTRACE00000000000000009',
})

/** `PermissionGuard`'s 403 (`platform/http/permission.guard.ts`), envelope verbatim. */
const PERMISSION_DENIED = {
  code: 'PermissionDenied',
  message_ar: 'ليست لديك صلاحية لهذا الإجراء',
  message_en: 'this action requires one of: org.client.read',
  details: { required: ['org.client.read'] },
  trace_id: '01JTRACE00000000000000010',
}

// ── the fetch stub ──────────────────────────────────────────────────────────

type Reply = { status?: number; body: unknown }

type Recorded = {
  method: string
  path: string
  query: URLSearchParams
  body: Record<string, unknown> | undefined
  headers: Headers
}

type Route = {
  method: string
  path: RegExp
  reply: Reply | ((req: Recorded, match: RegExpExecArray) => Reply)
}

let routes: Route[] = []
let calls: Recorded[] = []
/** Mutable per test: the successor endpoint writes into it, so a refetch sees the chain
 *  as the server now holds it rather than as the test set it up. */
let chains: Record<string, CommercialContractRow[]> = {}

/** Later registrations win, so a test can override a default without unstubbing. */
function serve(method: string, path: RegExp, reply: Route['reply']) {
  routes.unshift({ method, path, reply })
}

beforeEach(() => {
  routes = []
  calls = []
  chains = Object.fromEntries(Object.entries(SEEDED_CHAINS).map(([id, rows]) => [id, [...rows]]))

  vi.stubGlobal(
    'fetch',
    vi.fn((input: unknown, init: RequestInit = {}) => {
      const url = new URL(String(input), 'http://tajwal.test')
      const recorded: Recorded = {
        method: (init.method ?? 'GET').toUpperCase(),
        path: url.pathname,
        query: url.searchParams,
        body: typeof init.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : undefined,
        headers: new Headers(init.headers as HeadersInit | undefined),
      }
      calls.push(recorded)

      for (const route of routes) {
        const match = route.path.exec(recorded.path)
        if (!match || route.method !== recorded.method) continue
        const { status = 200, body } =
          typeof route.reply === 'function' ? route.reply(recorded, match) : route.reply
        return Promise.resolve(
          new Response(JSON.stringify(body), {
            status,
            headers: { 'content-type': 'application/json' },
          }),
        )
      }

      // Nothing in this file answers that request. Returned as an envelope rather than
      // thrown, so a screen reaching for an endpoint nobody planned says so out loud
      // instead of having the failure flattened into the client's NetworkError.
      return Promise.resolve(
        new Response(
          JSON.stringify({
            code: 'NoRouteInSpec',
            message_ar: 'لا يوجد ردّ معرّف لهذا الطلب في هذا الاختبار',
            message_en: `a01.spec.tsx has no route for ${recorded.method} ${recorded.path}`,
            details: {},
            trace_id: '01JTRACE00000000000000501',
          }),
          { status: 501, headers: { 'content-type': 'application/json' } },
        ),
      )
    }),
  )
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/** The seeded starting state: three clients, Cementra with a two-version chain. */
function serveSeededState() {
  serve('GET', /^\/api\/clients$/, (req) => {
    // The server owns the filter (`ClientListQuery`): `status` is the enum, and `q`
    // matches the code and both names. A FILTER only, never a join key (INV-8).
    const status = req.query.get('status')
    const q = (req.query.get('q') ?? '').trim().toLowerCase()
    const rows = CLIENT_ROWS.filter((row) => {
      const matchesStatus = !status || row.status === status
      const matchesQ =
        !q ||
        row.code.toLowerCase().includes(q) ||
        row.name_ar.includes(q) ||
        (row.name_en ?? '').toLowerCase().includes(q)
      return matchesStatus && matchesQ
    })
    return { body: listOf(rows) }
  })

  serve('GET', /^\/api\/clients\/([^/]+)$/, (_req, match) => {
    const row = CLIENT_ROWS.find((client) => client.id === match[1])
    return row ? { body: row } : { status: 404, body: notFound('client', match[1] ?? '') }
  })

  serve('GET', /^\/api\/clients\/([^/]+)\/commercial-contracts$/, (_req, match) => ({
    body: listOf(chains[match[1] ?? ''] ?? []),
  }))

  // A-1 shows a site count. `GET /sites?client=` is A-2's endpoint and out of this
  // file's scope, so it answers with an honest empty list and no case asserts on it —
  // present only so a wiring that reaches for it is not answered with a 501.
  serve('GET', /^\/api\/sites$/, { body: listOf([]) })

  serve('POST', /^\/api\/clients$/, (req) => ({
    body: {
      ...CEMENTRA,
      id: '01JCLIENT0000000000000NEW',
      code: String(req.body?.['code'] ?? 'CL-09'),
      name_ar: String(req.body?.['name_ar'] ?? ''),
      name_en: (req.body?.['name_en'] as string | null) ?? null,
      tags: (req.body?.['tags'] as string[] | undefined) ?? [],
      status: (req.body?.['status'] as ClientRow['status'] | undefined) ?? 'active',
      created_at: new Date().toISOString(),
    },
  }))

  serve('PUT', /^\/api\/clients\/([^/]+)$/, (req, match) => {
    const row = CLIENT_ROWS.find((client) => client.id === match[1])
    return row ? { body: { ...row, ...req.body } } : { status: 404, body: notFound('client', match[1] ?? '') }
  })

  serve('POST', /^\/api\/clients\/([^/]+)\/archive$/, (_req, match) => {
    const row = CLIENT_ROWS.find((client) => client.id === match[1])
    return row
      ? { body: { ...row, archived_at: new Date().toISOString() } }
      : { status: 404, body: notFound('client', match[1] ?? '') }
  })

  serve('POST', /^\/api\/commercial-contracts$/, (req) => {
    const created: CommercialContractRow = {
      ...CEMENTRA_V1,
      ...(req.body as Partial<CommercialContractRow>),
      id: '01JCONTRACT000000000NEW01',
      supersedes_commercial_contract_id: null,
    }
    chains[created.client_id] = [...(chains[created.client_id] ?? []), created]
    return { body: created }
  })

  serve('PUT', /^\/api\/commercial-contracts\/([^/]+)$/, (req, match) => {
    const found = contractById(match[1] ?? '')
    if (!found) return { status: 404, body: notFound('commercial contract', match[1] ?? '') }
    const updated = { ...found.row, ...(req.body as Partial<CommercialContractRow>) }
    chains[found.clientId] = (chains[found.clientId] ?? []).map((row) =>
      row.id === updated.id ? updated : row,
    )
    return { body: updated }
  })

  /**
   * `CommercialContractRepository.createSuccessor`: closes the predecessor at
   * `effective_from` and opens the successor on it, in ONE transaction, returning BOTH
   * rows (`ContractSuccession`). The pair is the point — a service that returned only
   * the new row would leave the caller asserting the absence of an overlap instead of
   * the presence of a chain.
   */
  serve('POST', /^\/api\/commercial-contracts\/([^/]+)\/successor$/, (req, match) => {
    const found = contractById(match[1] ?? '')
    if (!found) return { status: 404, body: notFound('commercial contract', match[1] ?? '') }
    const { row: predecessor, clientId } = found
    const effectiveFrom = String(req.body?.['effective_from'] ?? '')
    const closed: CommercialContractRow = { ...predecessor, valid_to: effectiveFrom }
    const successor: CommercialContractRow = {
      ...predecessor,
      ...(req.body as Partial<CommercialContractRow>),
      id: CEM_V3,
      valid_from: effectiveFrom,
      valid_to: (req.body?.['valid_to'] as string | null | undefined) ?? null,
      supersedes_commercial_contract_id: predecessor.id,
      created_at: new Date().toISOString(),
    }
    chains[clientId] = [
      ...(chains[clientId] ?? []).map((row) => (row.id === predecessor.id ? closed : row)),
      successor,
    ]
    return { body: { predecessor: closed, successor } }
  })
}

function contractById(id: string): { row: CommercialContractRow; clientId: string } | undefined {
  for (const [clientId, rows] of Object.entries(chains)) {
    const row = rows.find((candidate) => candidate.id === id)
    if (row) return { row, clientId }
  }
  return undefined
}

/** The 404 `notFoundOn404` translates a service's "does not exist" into. */
const notFound = (entity: string, id: string) => ({
  code: 'NotFoundException',
  message_ar: 'المورد غير موجود',
  message_en: `${entity} ${id} does not exist`,
  details: {},
  trace_id: '01JTRACE00000000000000404',
})

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[A1.path]}>
        <A01Clients screen={A1} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

// ── reading the page ────────────────────────────────────────────────────────

const callsTo = (method: string, path: RegExp) =>
  calls.filter((call) => call.method === method && path.test(call.path))

/** Everything that is not a read. Used where INV-10 and DS-59 need "nothing was sent". */
const mutations = () => calls.filter((call) => call.method !== 'GET')

/**
 * The `<section class="card">` whose header matches. `Card` is a DO-NOT-EDIT primitive
 * and its header is the only stable handle on a region of this page — A-1 has five
 * cards and most of the assertions below are about ONE of them.
 */
function cardTitled(title: RegExp): HTMLElement {
  const found = Array.from(document.querySelectorAll<HTMLElement>('section.card')).find((card) =>
    title.test(card.querySelector('header')?.textContent ?? ''),
  )
  if (!found) throw new Error(`A-1 has no card titled ${title} on screen`)
  return found
}

/** The client list row carrying `text`, located the way a user points at one. */
function clientRow(text: string): HTMLElement {
  const row = screen
    .getAllByRole('row')
    .find((candidate) => (candidate.textContent ?? '').includes(text))
  if (!row) {
    throw new Error(`the client list has no row for «${text}» — it is not reading GET /api/clients`)
  }
  return row
}

/**
 * Select a client and wait for ITS contracts to arrive. Selecting a row is how the
 * approved layout switches the right-hand column; the helper keeps that mechanic out of
 * the tests so they read as statements about behaviour.
 */
async function selectClient(client: ClientRow) {
  fireEvent.click(clientRow(client.name_ar))
  await waitFor(() =>
    expect(
      callsTo('GET', new RegExp(`^/api/clients/${client.id}/commercial-contracts$`)).length,
      `selecting «${client.name_ar}» sent no GET /api/clients/${client.id}/commercial-contracts — ` +
        'the contract card is still reading the module-level CONTRACT_VERSIONS',
    ).toBeGreaterThan(0),
  )
}

/** The version timeline's entries, oldest first (`Timeline` renders an `<ol>`). */
const versionItems = () => within(cardTitled(/إصدارات العقد/)).getAllByRole('listitem')

/** Every dd/MM/yyyy in an element, in document order. */
const datesIn = (el: HTMLElement) => (el.textContent ?? '').match(/\d{2}\/\d{2}\/\d{4}/g) ?? []

function actionButton(name: RegExp, why: string): HTMLElement {
  const [button] = screen.queryAllByRole('button', { name })
  if (!button) throw new Error(`A-1 offers no ${name} control — ${why}`)
  return button
}

/**
 * The open Modal/Drawer surface. Neither primitive sets `role="dialog"`
 * (`src/ui/Modal.tsx`), so the overlay is what identifies it; scoping form queries to it
 * matters because the detail card and the form label the same two flags.
 */
function openDialog(): HTMLElement {
  const dialog = document.querySelector<HTMLElement>('.fixed.inset-0.z-50')
  if (!dialog) throw new Error('no form is open — the action did not open one')
  return dialog
}

/** The input/select of the `<Field>` whose label matches. */
function fieldControl(label: RegExp, root: HTMLElement = document.body): HTMLElement {
  const found = Array.from(root.querySelectorAll('label')).find((candidate) =>
    label.test(candidate.textContent ?? ''),
  )
  if (!found) throw new Error(`no field labelled ${label} in this form`)
  const inner = found.querySelector<HTMLElement>('input, select, textarea')
  if (inner) return inner
  const control = found.parentElement?.querySelector<HTMLElement>('input, select, textarea')
  if (!control) throw new Error(`the field labelled ${label} has no control in it`)
  return control
}

/** The `<Field>` wrapper a control sits in — where `Field error` renders (DS-33). */
function fieldOf(control: HTMLElement): HTMLElement {
  let node: HTMLElement | null = control.parentElement
  while (node && !node.querySelector('label')) node = node.parentElement
  if (!node) throw new Error('the control is not inside a <Field>')
  return node
}

/**
 * Press a flag. `Toggle` is a `<label>` wrapping a `<span onClick>` with no input and no
 * `disabled` attribute (`src/ui/Field.tsx`), so neither `role="checkbox"` nor
 * `element.disabled` exists to ask about — the knob is clicked directly.
 */
function pressFlag(label: RegExp, root: HTMLElement = document.body) {
  const found = flagLabelled(label, root)
  if (!found) throw new Error(`no flag labelled ${label} in this form`)
  press(found)
}

/** The same, where the point is that pressing achieves nothing — a locked contract may
 *  legitimately render its flags as `ReadOnly` text with no control at all. */
function pressFlagIfPresent(label: RegExp, root: HTMLElement = document.body) {
  const found = flagLabelled(label, root)
  if (found) press(found)
}

const flagLabelled = (label: RegExp, root: HTMLElement) =>
  Array.from(root.querySelectorAll<HTMLElement>('label')).find((candidate) =>
    label.test(candidate.textContent ?? ''),
  )

function press(el: HTMLElement) {
  const box = el.querySelector<HTMLElement>('input')
  if (box) {
    fireEvent.click(box)
    return
  }
  for (const span of Array.from(el.querySelectorAll<HTMLElement>('span'))) fireEvent.click(span)
  fireEvent.click(el)
}

/**
 * The value beside a `<Stat>` label. `Stat` renders the micro label and its value as
 * siblings (`src/ui/Field.tsx`), and `.micro` is the documented Arabic micro-label class
 * (`app/AGENTS.md`, density reference) — the only handle a dense definition block gives.
 */
function statValue(label: RegExp): string {
  const found = Array.from(document.querySelectorAll<HTMLElement>('.micro')).find((candidate) =>
    label.test(candidate.textContent ?? ''),
  )
  if (!found) throw new Error(`the contract card has no ${label} stat on it`)
  return (found.nextElementSibling?.textContent ?? '').trim()
}

/**
 * Everything inside `root` a user could plausibly press. `button` and `input` cover the
 * obvious; `cursor-pointer` covers the design system's own switches — `Toggle`'s knob
 * and the prototype's recognition badge are spans, and a span that changes a value is
 * exactly the "looks editable" affordance the read-only cards must not have.
 */
const pressables = (root: HTMLElement) =>
  Array.from(root.querySelectorAll<HTMLElement>('button, input, [class*="cursor-pointer"]')).filter(
    (el) => !(el as HTMLButtonElement).disabled,
  )

/** Walk a confirmation step if the screen offers one, so the tests below assert what
 *  reaches the server rather than the shape of the dialogue. */
function confirmIfAsked() {
  const [confirm] = screen.queryAllByRole('button', { name: /تأكيد|نعم، /})
  if (confirm) fireEvent.click(confirm)
}

const idempotencyKeyOf = (call: Recorded) => call.headers.get('Idempotency-Key') ?? undefined

// ── the client list (GET /api/clients) ──────────────────────────────────────

describe('the client list comes from GET /api/clients', () => {
  it('renders the clients the server sent, and only those', async () => {
    serveSeededState()
    mount()

    await waitFor(() =>
      expect(
        callsTo('GET', /^\/api\/clients$/).length,
        'A-1 never asked for GET /api/clients — it is still reading the CLIENTS fixture',
      ).toBeGreaterThan(0),
    )

    // «شركة البوتاس العربية» exists only in the server's answer, and «العطارات للطاقة»
    // only in `packages/seed-data`. CONVENTIONS §6 is explicit that a wired screen
    // DELETES its fake-data fallback rather than commenting it out, and this is why: a
    // client list that quietly falls back on the seed shows contracts nobody signed
    // next to contracts somebody did, with nothing to tell them apart.
    expect(await waitFor(() => clientRow(POTASH_NAME))).toBeTruthy()
    expect(clientRow(CEMENTRA_NAME)).toBeTruthy()
    for (const name of PROTOTYPE_ONLY_CLIENTS) {
      expect(
        screen.queryAllByText(name),
        `«${name}» is on screen and the server never sent it — the list is reading CLIENTS`,
      ).toHaveLength(0)
    }

    // `code` is what a client is called in every other module's foreign key; a list
    // that shows only a name cannot be reconciled against a price list or an invoice.
    expect(screen.getAllByText(/CL-08/).length).toBeGreaterThan(0)
  })

  it('renders every status the API can send in Arabic, and never leaks the raw enum', async () => {
    // `client.status` is the closed set `active | renewing | ended` (contracts/org.ts),
    // stored in English because it is a database CHECK. Those are three words no Arabic
    // -speaking project manager should ever be shown, and «ended» next to a live
    // contract is worse than untranslated — it reads as a state, wrongly.
    serveSeededState()
    serve('GET', /^\/api\/clients$/, {
      body: listOf([CEMENTRA, JPMC, { ...POTASH, status: 'ended' as const }]),
    })
    mount()

    await waitFor(() => clientRow(CEMENTRA_NAME))
    expect(within(clientRow(CEMENTRA_NAME)).getByText('نشط')).toBeTruthy()
    expect(within(clientRow('شركة مناجم الفوسفات الأردنية')).getByText('قيد التجديد')).toBeTruthy()
    expect(within(clientRow(POTASH_NAME)).getByText('منتهٍ')).toBeTruthy()

    for (const raw of ['active', 'renewing', 'ended']) {
      expect(
        screen.queryAllByText(new RegExp(`\\b${raw}\\b`)),
        `«${raw}» is being shown to the user instead of its Arabic label`,
      ).toHaveLength(0)
    }
  })

  it('states the row count the SERVER computed over the filtered set (INV-9)', async () => {
    serveSeededState()
    mount()
    await waitFor(() => clientRow(CEMENTRA_NAME))

    // Three clients, and the server says three. `DataTable`'s footer counts the rows it
    // was handed and `RowCount` states the number it is given, so either primitive can
    // carry this — but the number must come from `total_row_count`, because the moment
    // the browser counts for itself the count stops being about the filtered SET and
    // starts being about the page. That gap is how a SUBTOTAL over a filtered range hid
    // 42,368 JOD (PRD-INV-9).
    const stated = () => (document.body.textContent ?? '').replace(/\s+/g, ' ')
    expect(stated(), 'the list does not state how many clients the server counted').toMatch(
      /(محسوب عن|الإجمالي عن) 3 /,
    )

    // Now let the SERVER filter. `q` matches the code and both names (`ClientListQuery`),
    // so «potash» finds a client the prototype's own filter — which reads `name`,
    // `nameEn`, `contractNo` and `id` off `CLIENTS` — cannot find at all.
    fireEvent.change(screen.getByPlaceholderText(/العميل/), { target: { value: 'potash' } })

    await waitFor(() =>
      expect(
        callsTo('GET', /^\/api\/clients$/).some((call) => call.query.get('q') === 'potash'),
        'typing in the search box never reached the server — the screen is filtering a list it already had',
      ).toBe(true),
    )
    await waitFor(() => expect(clientRow(POTASH_NAME)).toBeTruthy())
    expect(stated(), 'the count still describes the unfiltered list').toMatch(
      /(محسوب عن|الإجمالي عن) 1 /,
    )
  })

  it('sends the status filter as the API enum, not as the Arabic label', async () => {
    serveSeededState()
    mount()
    await waitFor(() => clientRow(CEMENTRA_NAME))

    const select = screen
      .getAllByRole('combobox')
      .find((candidate) => /قيد التجديد/.test(candidate.textContent ?? ''))
    if (!select) throw new Error('A-1 has no status filter on screen')
    const option = within(select).getByRole('option', { name: /قيد التجديد/ }) as HTMLOptionElement
    fireEvent.change(select, { target: { value: option.value } })

    // The user picks «قيد التجديد»; `client.status` is `renewing`. A screen that puts
    // the label on the query string asks the server for a status no CHECK constraint
    // allows, and `list()` answers with an empty set — an empty list that looks like a
    // fact about the business rather than a mistranslation.
    await waitFor(() =>
      expect(
        callsTo('GET', /^\/api\/clients$/).map((call) => call.query.get('status')),
        'the status filter did not reach the server as `renewing`',
      ).toContain('renewing'),
    )
    await waitFor(() => expect(clientRow('شركة مناجم الفوسفات الأردنية')).toBeTruthy())
    expect(
      screen.queryAllByText(CEMENTRA_NAME),
      'the list still shows a client the server excluded from the filtered answer',
    ).toHaveLength(0)
  })

  it('shows an empty list when the server has none, not the seven it used to have', async () => {
    serveSeededState()
    serve('GET', /^\/api\/clients$/, { body: listOf([]) })
    mount()

    // A legal entity with no clients yet is the first screen of a fresh install. The
    // failure this guards is not cosmetic: a demo list rendered over an empty database
    // invites somebody to select a client that does not exist and post a contract
    // against it.
    await waitFor(() =>
      expect(
        screen.queryAllByText(CEMENTRA_NAME),
        'the server returned no clients and the screen showed the fixture anyway',
      ).toHaveLength(0),
    )
    expect(screen.getAllByText(/لا يوجد عملاء/).length).toBeGreaterThan(0)
  })

  it("shows the API's Arabic message when the read is refused, and no fixture behind it", async () => {
    serveSeededState()
    serve('GET', /^\/api\/clients$/, { status: 403, body: PERMISSION_DENIED })
    mount()

    // `org.client.read` is denied to a site supervisor and to a department head
    // (`api/test/authz/matrix.ts`). The permission column on `ScreenDef` keeps A-1 out
    // of their sidebar, but the sidebar is not the security boundary — the API is — and
    // a screen reached by a bookmark must say what the server said. Falling back to
    // `CLIENTS` here would show commercial terms to exactly the roles the matrix denies.
    await waitFor(() =>
      expect(screen.getAllByText(PERMISSION_DENIED.message_ar).length).toBeGreaterThan(0),
    )
    expect(screen.queryAllByText(CEMENTRA_NAME)).toHaveLength(0)
  })
})

// ── the contract chain (GET /clients/{id}/commercial-contracts) ─────────────

describe('the version timeline is the successor chain', () => {
  it('asks for the whole chain of the selected client, and of no one else', async () => {
    serveSeededState()
    mount()
    await waitFor(() => clientRow(CEMENTRA_NAME))
    await selectClient(CEMENTRA)

    // Without `as_of` the list is every version of every code the client has, ordered
    // by `(code, valid_from)`; WITH it the server returns the single row live that day
    // (`PgCommercialContractService.list`). A timeline built from an `as_of` query is a
    // timeline with one entry in it — the exact opposite of what it is for.
    const requests = callsTo('GET', /\/commercial-contracts$/)
    expect(requests[0]?.query.get('as_of'), 'the timeline pinned itself to a single date').toBeNull()

    // §5 wires A-1 with `useCommercialContracts(clientId)` — singular. A screen that
    // fetches every listed client's contracts to fill a column in the list is an N+1
    // against an endpoint that costs a scan per call, and it says nothing the client
    // row itself carries.
    expect(
      requests.every((call) => call.path.includes(CEMENTRA_ID)),
      'contracts were fetched for clients the user has not selected',
    ).toBe(true)
  })

  it('renders one entry per version the server sent, oldest first', async () => {
    serveSeededState()
    mount()
    await waitFor(() => clientRow(CEMENTRA_NAME))
    await selectClient(CEMENTRA)

    // The prototype SYNTHESISES a history: `CONTRACT_VERSIONS` builds one to three
    // versions per client from `i % 3` and `i % 2` over the seed array, captions them
    // «توقيع العقد الأصلي» / «تجديد سنوي — مراجعة الأسعار» / «الإصدار الساري حالياً» and
    // numbers them 1..n. None of it happened. A version history is a legal record of
    // what was agreed when — it is the answer to "which terms priced July?" — and an
    // invented one answers that question confidently and wrongly.
    await waitFor(() => expect(versionItems()).toHaveLength(2))
    const items = versionItems()
    expect(datesIn(items[0]!)[0], 'the chain is not oldest-first').toBe(displayed(LAST_YEAR))

    for (const invented of ['توقيع العقد الأصلي', 'تجديد سنوي — مراجعة الأسعار', 'الإصدار الساري حالياً']) {
      expect(
        screen.queryAllByText(invented),
        `«${invented}» is a caption from CONTRACT_VERSIONS — the timeline is still synthesised`,
      ).toHaveLength(0)
    }

    // The chain is what «عدد إصدارات العقد» counts; there is nothing else to count. The
    // prototype's answer is 3 here, and it is 3 because of an `i % 2` on the client's
    // index in a seed array.
    expect(statValue(/عدد إصدارات/), 'the version count is not the chain the server sent').toBe('2')
  })

  it('joins the versions half-open: one closes on the day the next opens', async () => {
    serveSeededState()
    mount()
    await waitFor(() => clientRow(CEMENTRA_NAME))
    await selectClient(CEMENTRA)
    await waitFor(() => expect(versionItems()).toHaveLength(2))
    const [older, live] = versionItems()

    // `[from, to)` (PD-23, migration 0101). `CEM_V1.valid_to` and `CEM_V2.valid_from`
    // are the SAME date because that date belongs to the successor: the predecessor's
    // last day is the day before. A screen that renders the closing bound as "to and
    // including" shows two versions live on one day, which is precisely the state the
    // `EXCLUDE USING gist` constraint exists to make impossible.
    expect(datesIn(older!), 'the closed version does not state the day it closed').toEqual([
      displayed(LAST_YEAR),
      displayed(MONTH_START),
    ])

    // And the live one has no end date at all — `valid_to` is null. Rendering one
    // anyway, or coercing the null through `fmtDate`, tells a project manager the
    // contract lapses on a day nobody agreed to.
    expect(
      datesIn(live!),
      'the open-ended version was given a closing date the contract does not have',
    ).toEqual([displayed(MONTH_START)])
    expect(live!.textContent ?? '').toMatch(/ساري|مستمر|مفتوح/)
  })

  it('renders every date monospace and LTR inside the Arabic page', async () => {
    serveSeededState()
    mount()
    await waitFor(() => clientRow(CEMENTRA_NAME))
    await selectClient(CEMENTRA)

    // DS-11 / DS-51: every date, amount, hour and code is monospace and LTR-isolated
    // inside the RTL page. `.num` is what carries that, whether it lands on the span or
    // on the cell around it. A date that inherits RTL renders its segments in the wrong
    // order at the boundary between Arabic and digits — 01/09/2026 read as 2026/09/01.
    const start = await waitFor(() =>
      within(cardTitled(/بيانات العقد/)).getByText(displayed(MONTH_START)),
    )
    expect(start.closest('.num'), 'the contract start date is not rendering through .num').toBeTruthy()
  })

  it('describes the version that is live TODAY, not the first row of the chain', async () => {
    serveSeededState()
    mount()
    await waitFor(() => clientRow(CEMENTRA_NAME))
    await selectClient(CEMENTRA)

    const card = cardTitled(/بيانات العقد/)
    // The header card is what somebody reads before they act — before they approve a
    // sheet, quote a rate, or tell a client what was agreed. The chain arrives ordered
    // by `valid_from`, so `rows[0]` is the OLDEST version: a card that renders it shows
    // last year's terms under this year's client name, with no visible sign of it.
    await waitFor(() =>
      expect(
        within(card).getAllByText(displayed(MONTH_START)).length,
        'the contract card is not showing the version in force today',
      ).toBeGreaterThan(0),
    )
    expect(
      within(card).queryAllByText(displayed(LAST_YEAR)),
      'the contract card is describing the superseded version',
    ).toHaveLength(0)
    // `valid_to` is null on the live row, and «مفتوح» is the screen's own word for it.
    expect(within(card).getAllByText(/مفتوح|مستمر|ساري/).length).toBeGreaterThan(0)
  })
})

// ── the two faces phases 2 and 7 own (§5) ───────────────────────────────────

describe('the read-only faces say which phase fills them', () => {
  it('renders holiday recognition read-only, with nothing in it that can be set', async () => {
    serveSeededState()
    mount()
    await waitFor(() => clientRow(CEMENTRA_NAME))
    await selectClient(CEMENTRA)

    const card = cardTitled(/الاعتراف بالعطل/)
    // `holiday_recognition_policy_id` is written by phase 2 (BR-22, FR-FRI-11) and is
    // null on every contract in phase 1; there is no holiday endpoint in §4 at all. The
    // prototype nonetheless lists eight 2026 holidays from `HOLIDAYS_2026` and lets the
    // user toggle a «معترفة» badge per holiday per client. Nothing receives that click:
    // it lands in a `useState` map and dies with the page.
    //
    // §5 asks for `ReadOnly` plus a phase hint instead, and the reason is the one this
    // whole file is about — a control that looks editable and silently does nothing is
    // worse than an absent one. An operations manager who has ticked «معترفة» for
    // Cementra's Eid believes the client is being billed for it.
    expect(
      within(card).queryAllByText(/معترفة/),
      'the card still claims a per-holiday recognition state the API has never sent',
    ).toHaveLength(0)
    expect(
      pressables(card),
      'the holiday card still offers a live control — phase 2 has not written this yet',
    ).toHaveLength(0)
    expect(card.textContent ?? '', 'the card does not say which phase fills it').toMatch(
      /المرحلة (الثانية|2)/,
    )
  })

  it('shows the live version’s special-month face, and cannot switch it in place', async () => {
    serveSeededState()
    mount()
    await waitFor(() => clientRow(CEMENTRA_NAME))
    await selectClient(CEMENTRA)

    const card = cardTitled(/وجه الفوترة للأشهر الخاصة/)
    // FR-ROS-5a(c). `special_month_billing_face` is `value | ratio` on the contract, and
    // the LIVE Cementra version says `ratio` — the prototype's `CLIENTS` says «قيمة» for
    // the same client, so the two cannot both be on screen.
    await waitFor(() =>
      expect(
        within(card).getAllByText(/نسبة/).length,
        'the card is not showing the face the live contract version carries',
      ).toBeGreaterThan(0),
    )

    // A `Segmented` renders BOTH options at all times, so the face being visible proves
    // nothing on its own; the other option being ABSENT is what distinguishes a value
    // from a switch. And the switch has to go: the face is a term of a contract that has
    // started, so changing it in place is a 409, and the linked special periods it is
    // read against are phase 7's (§5).
    expect(
      within(card).queryAllByText(/قيمة ثابتة/),
      'the face is still a two-way switch offering the option the contract does not have',
    ).toHaveLength(0)
    expect(pressables(card), 'the special-month face can still be switched in place').toHaveLength(0)
    expect(card.textContent ?? '', 'the card does not say which phase fills it').toMatch(
      /المرحلة (السابعة|7)/,
    )
    expect(mutations(), 'rendering the face sent something to the server').toHaveLength(0)
  })
})

// ── the successor (gate.md §3.8) ────────────────────────────────────────────

describe('a started contract is amended by a successor, never edited', () => {
  it('locks the in-place controls and offers the successor route instead (DS-59)', async () => {
    serveSeededState()
    mount()
    await waitFor(() => clientRow(CEMENTRA_NAME))
    await selectClient(CEMENTRA)

    // Cementra's live version began at the start of this month, so `valid_from <=
    // today()` and `update()` refuses it (`commercial-contract.service.ts`). DS-59 says
    // a locked record shows disabled fields and a «مقفل» badge, NEVER an error message
    // on attempted edit: a toggle that flips, posts, and produces a 409 has walked the
    // user through a decision the system was never going to accept, and has left the
    // knob showing a value that is not what the contract says.
    pressFlagIfPresent(/فوترة افتراضية/)
    pressFlagIfPresent(/اعتماد العميل/)

    expect(
      mutations().map((call) => `${call.method} ${call.path}`),
      'flipping a flag on a contract that has already started sent a write',
    ).toHaveLength(0)
    // And it must not report a change it did not make. The prototype answers a flip with
    // «تم إيقاف الفوترة الافتراضية» in the toolbar — a confirmation of nothing.
    expect(
      screen.queryAllByText(/تم إيقاف|تم تفعيل|تم ضبط/),
      'the screen confirmed a change that was never sent anywhere',
    ).toHaveLength(0)

    expect(cardTitled(/بيانات العقد/).textContent ?? '').toMatch(/مقفل/)
    expect(
      actionButton(/خلف/, 'a started contract can only be changed by a successor'),
    ).toBeTruthy()
  })

  it('posts the changed fields and effective_from to /successor, with an Idempotency-Key', async () => {
    serveSeededState()
    mount()
    await waitFor(() => clientRow(CEMENTRA_NAME))
    await selectClient(CEMENTRA)

    fireEvent.click(actionButton(/خلف/, 'gate.md §3.8 creates one from this screen'))
    const form = openDialog()
    fireEvent.change(fieldControl(/اعتبار|ساري من/, form), {
      target: { value: NEXT_MONTH_START },
    })
    pressFlag(/فوترة افتراضية/, form)
    fireEvent.click(within(form).getByRole('button', { name: /حفظ/ }))

    const [post] = await waitFor(() => {
      const posts = callsTo('POST', /\/successor$/)
      if (posts.length === 0) throw new Error('the successor form sent nothing')
      return posts
    })

    expect(post?.path).toBe(`/api/commercial-contracts/${CEM_V2}/successor`)
    // `effective_from` does two things at once — it closes the predecessor and opens
    // this row — which is why `commercialContractSuccessorSchema` requires it and why a
    // successor form that defaults it to today would silently re-price the month
    // already being worked.
    expect(post?.body?.['effective_from'], 'the successor carries no effective date').toBe(
      NEXT_MONTH_START,
    )
    expect(post?.body?.['billable_default'], 'the change the user made did not reach the server').toBe(
      false,
    )

    // The schema is deliberately NOT a partial of the create payload: `client_id` and
    // `code` are absent because a successor is the same contract under the same code —
    // the exclusion constraint keys on the pair. A body that names them invites a form
    // to offer them, and a "successor" under a different code is a second contract
    // wearing the first one's history.
    expect(post?.body?.['client_id'], 'a successor may not restate the client').toBeUndefined()
    expect(post?.body?.['code'], 'a successor may not restate the contract code').toBeUndefined()

    // Two deliberate submissions are two intentions; one submission clicked twice on a
    // slow connection is not two versions of a contract to reconcile afterwards.
    expect(idempotencyKeyOf(post!), 'the successor went out without an Idempotency-Key').toBeTruthy()
  })

  it('shows both versions on the timeline once the successor lands (gate §3.8)', async () => {
    serveSeededState()
    mount()
    await waitFor(() => clientRow(CEMENTRA_NAME))
    await selectClient(CEMENTRA)
    await waitFor(() => expect(versionItems()).toHaveLength(2))

    fireEvent.click(actionButton(/خلف/, 'gate.md §3.8 creates one from this screen'))
    const form = openDialog()
    fireEvent.change(fieldControl(/اعتبار|ساري من/, form), {
      target: { value: NEXT_MONTH_START },
    })
    pressFlag(/فوترة افتراضية/, form)
    fireEvent.click(within(form).getByRole('button', { name: /حفظ/ }))

    // gate.md §3 check 8, verbatim: *create a successor contract effective next month →
    // the timeline shows both versions*. Both — the one that was live and the one taking
    // over — because that is the whole claim the screen makes about dated data. The
    // server is the source of truth for the chain, so the mutation invalidates the list
    // rather than splicing its response into local state; the response's `predecessor`
    // is a CLOSED row now, and a screen that keeps the open one it already had shows a
    // version that overlaps its own successor.
    await waitFor(() => expect(versionItems()).toHaveLength(3))
    const items = versionItems()
    expect(
      datesIn(items[1]!),
      'the predecessor was not closed on the day the successor takes effect',
    ).toEqual([displayed(MONTH_START), displayed(NEXT_MONTH_START)])
    expect(datesIn(items[2]!), 'the successor is not on the timeline').toEqual([
      displayed(NEXT_MONTH_START),
    ])
  })

  it('never asks the server for a version of nothing', async () => {
    serveSeededState()
    mount()
    await waitFor(() => clientRow(CEMENTRA_NAME))
    await selectClient(CEMENTRA)

    fireEvent.click(actionButton(/خلف/, 'gate.md §3.8 creates one from this screen'))
    const form = openDialog()
    fireEvent.change(fieldControl(/اعتبار|ساري من/, form), {
      target: { value: NEXT_MONTH_START },
    })
    fireEvent.click(within(form).getByRole('button', { name: /حفظ/ }))

    // `commercialContractSuccessorSchema`'s own refinement: *"a successor with no
    // changed field is a version of nothing"*. §5 binds these forms to the contracts'
    // Zod schema — the same schema the API validates with — precisely so the refusal
    // arrives as a field error the form can render rather than as a 422 after the round
    // trip. A successor identical to its predecessor is not harmless either: it closes a
    // live row and opens an identical one, so every downstream reference now points at a
    // version whose only difference is that somebody pressed save.
    expect(
      callsTo('POST', /\/successor$/),
      'an untouched successor form was posted to the server',
    ).toHaveLength(0)
    expect(
      document.querySelector('.fixed.inset-0.z-50'),
      'the form closed as though something had been saved',
    ).toBeTruthy()
  })
})

// ── in-place PUT, while it is still legal ───────────────────────────────────

describe('a contract that has not started yet is edited in place', () => {
  it('PUTs the whole row, not a patch of the field that changed', async () => {
    serveSeededState()
    mount()
    await waitFor(() => clientRow(POTASH_NAME))
    await selectClient(POTASH)

    fireEvent.click(actionButton(/تعديل/, 'a contract whose valid_from is in the future is editable'))
    const form = openDialog()
    pressFlag(/اعتماد العميل/, form)
    fireEvent.click(within(form).getByRole('button', { name: /حفظ/ }))

    const [put] = await waitFor(() => {
      const requests = callsTo('PUT', /^\/api\/commercial-contracts\//)
      if (requests.length === 0) throw new Error('the edit form sent nothing')
      return requests
    })
    expect(put?.path).toBe(`/api/commercial-contracts/${POTASH_C1}`)
    expect(put?.body?.['client_approval_enabled']).toBe(true)

    // `updateCommercialContractSchema` IS `createCommercialContractSchema` — a `PUT` is
    // a FULL REPLACEMENT, not a patch (contracts/org.ts). That is not a stylistic
    // choice: every field carries a `.default()`, so a body that simply does not mention
    // `status` writes `active` over a contract that is `renewing`, and one that omits
    // `valid_from` re-dates the row to whatever the schema falls back to. A form that
    // submits only what the user touched quietly rewrites the rest.
    expect(put?.body?.['status'], 'the PUT omitted status and would reset it to active').toBe(
      'renewing',
    )
    expect(put?.body?.['client_id'], 'the PUT omitted the client the contract belongs to').toBe(
      POTASH_ID,
    )
    expect(put?.body?.['code']).toBe('CNT-2027-002')
    expect(put?.body?.['valid_from']).toBe(NEXT_MONTH_START)
    expect(idempotencyKeyOf(put!), 'the edit went out without an Idempotency-Key').toBeTruthy()
  })

  it('renders a 409 DatedRowStarted inline on the dates, and keeps the timeline', async () => {
    serveSeededState()
    serve('PUT', new RegExp(`^/api/commercial-contracts/${POTASH_C1}$`), {
      status: 409,
      body: datedRowStarted(POTASH_C1, NEXT_MONTH_START),
    })
    mount()
    await waitFor(() => clientRow(POTASH_NAME))
    await selectClient(POTASH)

    fireEvent.click(actionButton(/تعديل/, 'a contract whose valid_from is in the future is editable'))
    const form = openDialog()
    pressFlag(/اعتماد العميل/, form)
    fireEvent.click(within(form).getByRole('button', { name: /حفظ/ }))

    // This is the case the UI cannot pre-empt. The screen knew, when it loaded, that the
    // contract had not started; between then and the save the date passed, or somebody
    // else amended it. The server owns that clock and answers 409 — and what the user
    // needs is not a toast that vanishes but the refusal attached to the FIELD it is
    // about, because the fix is a date: either amend with a successor, or start later.
    // (§5's E-3 bullet asks for the same treatment of its own 409: *renders inline on
    // the dates*.)
    await waitFor(() =>
      expect(
        screen.getAllByText(datedRowStarted(POTASH_C1, NEXT_MONTH_START).message_ar).length,
        'the 409 came back and the user was not told what it said',
      ).toBeGreaterThan(0),
    )
    const dateField = fieldOf(fieldControl(/اعتبار|ساري من/, openDialog()))
    expect(
      dateField.textContent ?? '',
      'the refusal is somewhere on the page but not on the field it is about',
    ).toMatch(/بدأ سريانه|خلف/)

    // The refusal replaces nothing. Losing the timeline to an error page means losing
    // the chain the reader was about to amend, and the way back to it.
    expect(versionItems().length).toBeGreaterThan(0)
    expect(clientRow(POTASH_NAME)).toBeTruthy()
  })
})

// ── the client record itself ────────────────────────────────────────────────

describe('a client is created and archived, never deleted', () => {
  it('archives through POST /clients/{id}/archive and sends no DELETE anywhere', async () => {
    serveSeededState()
    mount()
    await waitFor(() => clientRow(CEMENTRA_NAME))
    await selectClient(CEMENTRA)

    fireEvent.click(actionButton(/أرشفة/, 'INV-10 replaces deletion with archival'))
    confirmIfAsked()

    const [archive] = await waitFor(() => {
      const posts = callsTo('POST', /\/archive$/)
      if (posts.length === 0) throw new Error('the archive control sent nothing')
      return posts
    })
    expect(archive?.path).toBe(`/api/clients/${CEMENTRA_ID}/archive`)
    expect(idempotencyKeyOf(archive!)).toBeTruthy()

    // INV-10: nothing in this system is deleted. `archived_at` is set and the row stays,
    // because every contract, site, invoice and audit event that ever pointed at this
    // client must keep resolving — an archived client is still the answer to "who was
    // billed for May?". `ClientService.archive` carries no mandatory reason (§5.8 does
    // not list it, and `ClientController` says so in a comment), so no reason prompt is
    // asserted here on purpose.
    expect(
      calls.filter((call) => call.method === 'DELETE'),
      'A-1 sent a DELETE — nothing in this system is deleted (INV-10)',
    ).toHaveLength(0)
  })

  it('creates a client through POST /clients and re-reads the list from the server', async () => {
    serveSeededState()
    mount()
    await waitFor(() => clientRow(CEMENTRA_NAME))
    const readsBefore = callsTo('GET', /^\/api\/clients$/).length

    fireEvent.click(actionButton(/عميل جديد/, '§4 gives A-1 POST /clients'))
    const form = openDialog()
    fireEvent.change(fieldControl(/الرمز/, form), { target: { value: 'CL-09' } })
    fireEvent.change(fieldControl(/الاسم بالعرب/, form), { target: { value: 'شركة البترول الوطنية' } })
    fireEvent.click(within(form).getByRole('button', { name: /حفظ/ }))

    const [post] = await waitFor(() => {
      const posts = callsTo('POST', /^\/api\/clients$/)
      if (posts.length === 0) throw new Error('the new-client form sent nothing')
      return posts
    })
    expect(post?.body?.['code']).toBe('CL-09')
    expect(post?.body?.['name_ar']).toBe('شركة البترول الوطنية')
    expect(idempotencyKeyOf(post!)).toBeTruthy()

    // The list is the source of truth, so the mutation invalidates it rather than
    // pushing the response into local state — otherwise the list on screen and the list
    // on the server drift the moment anyone else adds a client too.
    await waitFor(() =>
      expect(
        callsTo('GET', /^\/api\/clients$/).length,
        'the list was not re-read after the client was created',
      ).toBeGreaterThan(readsBefore),
    )
  })
})
