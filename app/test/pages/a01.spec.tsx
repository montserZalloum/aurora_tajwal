import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ClientRow, CommercialContractRow, PriceListRow } from '@tajwal/contracts'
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
 * «إنشاء عقد» creates a client's FIRST contract (offered only while the chain is empty),
 * «تعديل العقد» edits one in place, «إصدار جديد للعقد» opens the successor form —
 * matching wording, the Arabic message it answers a started edit with — «أرشفة» archives
 * a client and «عميل جديد» creates one. Inside the
 * forms: «ساري اعتباراً من» is the successor's `effective_from`, «حتى تاريخ» the
 * `valid_to`; client participation is configured through a chain station, not the contract.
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

/**
 * A client that ENDED: `archived_at` set, row kept (INV-10). Not in `CLIENT_ROWS` because
 * the default list drops it — the server only returns it under `?include_archived=true`,
 * and A-1's «إظهار المؤرشفين» is the way to ask.
 */
const SHUTTERED_ID = '01JCLIENT0000000000000CL9'
const SHUTTERED_NAME = 'شركة الفنادق المتحدة — أُغلقت'
const SHUTTERED: ClientRow = {
  ...CEMENTRA,
  id: SHUTTERED_ID,
  code: 'CL-09',
  name_ar: SHUTTERED_NAME,
  name_en: 'United Hotels',
  tags: [],
  status: 'ended',
  archived_at: '2026-06-30T12:00:00.000Z',
}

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
  series_id: 'SERIES-CEMENTRA',
  contract_number: 'CNT-2026-011',
  valid_from: LAST_YEAR,
  valid_to: MONTH_START,
  price_list_id: PL_2025,
  invoice_template_id: TPL_CEM,
  // Phase 2 writes this (BR-22, FR-FRI-11). Null everywhere in phase 1, which is why
  // A-1 renders the holiday face read-only rather than pretending to own it.
  holiday_recognition_policy_id: null,
  special_month_billing_face: 'value',
  billable_default: true,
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
  external_reverify_days: 30,
  supersedes_commercial_contract_id: CEM_V1,
  correction_policy: 'credit_note',
  created_at: `${MONTH_START}T05:00:00.000Z`,
}

const JPMC_CONTRACT: CommercialContractRow = {
  ...CEMENTRA_V1,
  id: JPMC_C1,
  client_id: JPMC_ID,
  series_id: 'SERIES-JPMC',
  contract_number: 'CNT-2025-204',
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
  series_id: 'SERIES-POTASH',
  contract_number: 'CNT-2027-002',
  valid_from: NEXT_MONTH_START,
  valid_to: null,
  price_list_id: null,
  invoice_template_id: null,
  billable_default: true,
  status: 'renewing',
  created_at: '2026-08-19T06:20:00.000Z',
}

/**
 * The price lists of the estate, each hanging under ONE contract version row
 * (`price_list.commercial_contract_id`, NOT NULL) — which is why `GET /price-lists`
 * demands `?contract=` and why A-1's picker reads the whole chain: Cementra's 2025 list
 * sits under the superseded version, its 2026 list and a 2027 draft under the live one.
 * Potash has a single draft its future-dated contract does not point at yet; JPMC has
 * none at all. The names and periods are what a user recognises; the ids are what the payload carries.
 */
const PL_2027_DRAFT = '01JPRICELIST000000CEM2027'
const PL_POTASH = '01JPRICELIST00000POTASH01'

const priceList = (id: string, contractId: string, name: string, status: PriceListRow['status'], from: string, to: string | null): PriceListRow => ({
  id,
  legal_entity_id: 'TAJWAL',
  commercial_contract_id: contractId,
  series_id: contractId === POTASH_C1 ? 'SERIES-POTASH-PL' : 'SERIES-CEMENTRA-PL',
  name_ar: name,
  valid_from: from,
  valid_to: to,
  status,
  cloned_from_id: null,
  created_by: 'seed',
  created_at: '2026-01-04T07:00:02.000Z',
})

const PRICE_LISTS: PriceListRow[] = [
  priceList(PL_2025, CEM_V1, 'أسعار سمنترا ٢٠٢٥', 'superseded', LAST_YEAR, MONTH_START),
  priceList(PL_2026, CEM_V2, 'أسعار سمنترا ٢٠٢٦', 'active', MONTH_START, null),
  priceList(PL_2027_DRAFT, CEM_V2, 'أسعار سمنترا ٢٠٢٧', 'draft', NEXT_MONTH_START, null),
  priceList(PL_POTASH, POTASH_C1, 'أسعار البوتاس ٢٠٢٧', 'draft', NEXT_MONTH_START, null),
]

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
  message_ar: `العقد ${id} بدأ سريانه بالفعل — أنشئ إصداراً جديداً للعقد بدلاً من التعديل المباشر`,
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
    // `include_archived` is the opt-in (`ClientListQuery.includeArchived`): without it,
    // `archived_at IS NULL` is on the WHERE and the shuttered client is not in the answer.
    const includeArchived = req.query.get('include_archived') === 'true'
    const rows = [...CLIENT_ROWS, SHUTTERED].filter((row) => {
      if (row.archived_at && !includeArchived) return false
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

  // `PriceListController.list`: `?contract=` is REQUIRED (422 without it) and the answer
  // is the lists under THAT version row only.
  serve('GET', /^\/api\/price-lists$/, (req) => {
    const contract = req.query.get('contract')
    if (!contract) return { status: 422, body: { code: 'ValidationFailed', message_ar: 'العقد مطلوب', message_en: 'contract is required', details: {}, trace_id: '01JTRACE00000000000000422' } }
    return { body: listOf(PRICE_LISTS.filter((list) => list.commercial_contract_id === contract)) }
  })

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

  serve('POST', /^\/api\/clients\/([^/]+)\/unarchive$/, (_req, match) => {
    const row = [...CLIENT_ROWS, SHUTTERED].find((client) => client.id === match[1])
    return row
      ? { body: { ...row, archived_at: null } }
      : { status: 404, body: notFound('client', match[1] ?? '') }
  })

  serve('POST', /^\/api\/commercial-contracts$/, (req) => {
    const created: CommercialContractRow = {
      ...CEMENTRA_V1,
      ...(req.body as Partial<CommercialContractRow>),
      id: '01JCONTRACT000000000NEW01',
      series_id: '01JCONTRACT000000000NEW01',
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
      series_id: predecessor.series_id,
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

/**
 * The successor control. «إصدار جديد للعقد» is the label the card wears, matching the
 * wording of the Arabic message it answers a started edit with — the one route through a
 * locked contract.
 */
const SUCCESSOR_BUTTON = /إصدار جديد للعقد/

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

  it('names the price list by its CODE, not the ULID the contract row points at', async () => {
    serveSeededState()
    mount()
    await waitFor(() => clientRow(CEMENTRA_NAME))
    await selectClient(CEMENTRA)

    // `commercial_contract.price_list_id` is a ULID nobody recognises; the code is the
    // name A-4 and the picker call the list by. The live version (CEM_V2) points at
    // the live list name, and the card waits for `GET /price-lists?contract=` to say so.
    const card = cardTitled(/بيانات العقد/)
    await waitFor(() => expect(within(card).getByText(/أسعار سمنترا ٢٠٢٦/)).toBeTruthy())
    expect(card.textContent ?? '', 'the raw price_list_id is on the card').not.toContain(PL_2026)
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

describe('a started contract keeps dated terms fixed and allows its number label to change', () => {
  it('locks the dated term controls and offers the successor route (DS-59)', async () => {
    serveSeededState()
    mount()
    await waitFor(() => clientRow(CEMENTRA_NAME))
    await selectClient(CEMENTRA)

    // Cementra's live version began at the start of this month, so `valid_from <=
    // today()` and `update()` refuses it (`commercial-contract.service.ts`). DS-59 says
    // The dated term controls stay read-only; their changes go through a successor.
    pressFlagIfPresent(/فوترة افتراضية/)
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

    expect(cardTitled(/بيانات العقد/).textContent ?? '').toMatch(/مقفلة/)
    expect(isDisabled(actionButton(/تعديل العقد/, 'the contract-number label can be edited'))).toBe(false)
    expect(
      actionButton(SUCCESSOR_BUTTON, 'a started contract can only be changed by a successor'),
    ).toBeTruthy()
  })

  it('updates only the optional contract number on a started row', async () => {
    serveSeededState()
    serve('PUT', new RegExp(`^/api/commercial-contracts/${CEM_V2}$`), (req) => ({
      body: { ...CEMENTRA_V2, ...req.body },
    }))
    mount()
    await waitFor(() => clientRow(CEMENTRA_NAME))
    await selectClient(CEMENTRA)
    fireEvent.click(actionButton(/تعديل العقد/, 'started contract label edit is available'))
    const form = openDialog()
    expect(within(form).queryByLabelText(/ساري من تاريخ/)).toBeNull()
    expect(fieldControl(/رقم العقد/, form)).toBeTruthy()
    fireEvent.change(fieldControl(/رقم العقد/, form), { target: { value: 'CNT-UPDATED' } })
    fireEvent.click(within(form).getByRole('button', { name: /حفظ/ }))

    await waitFor(() => expect(callsTo('PUT', new RegExp(`/api/commercial-contracts/${CEM_V2}$`))).toHaveLength(1))
    const [put] = callsTo('PUT', new RegExp(`/api/commercial-contracts/${CEM_V2}$`))
    expect(put?.body).toMatchObject({
      contract_number: 'CNT-UPDATED',
      valid_from: CEMENTRA_V2.valid_from,
      valid_to: CEMENTRA_V2.valid_to,
      billable_default: CEMENTRA_V2.billable_default,
      status: CEMENTRA_V2.status,
    })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('shows the server refusal inside the started contract-number dialog', async () => {
    serveSeededState()
    serve('PUT', new RegExp(`^/api/commercial-contracts/${CEM_V2}$`), {
      status: 409,
      body: datedRowStarted(CEM_V2, CEMENTRA_V2.valid_from),
    })
    mount()
    await waitFor(() => clientRow(CEMENTRA_NAME))
    await selectClient(CEMENTRA)
    fireEvent.click(actionButton(/تعديل العقد/, 'a started contract label can be edited'))
    const form = openDialog()
    fireEvent.change(fieldControl(/رقم العقد/, form), { target: { value: 'CNT-REJECTED' } })
    fireEvent.click(within(form).getByRole('button', { name: /حفظ/ }))

    await waitFor(() => expect(callsTo('PUT', new RegExp(`/api/commercial-contracts/${CEM_V2}$`))).toHaveLength(1))
    expect(
      within(openDialog()).getByText(datedRowStarted(CEM_V2, CEMENTRA_V2.valid_from).message_ar),
      'the started-row refusal is visible in the dialog where the operator edited the number',
    ).toBeTruthy()
    expect(versionItems().length).toBeGreaterThan(0)
  })

  it('posts the changed fields and effective_from to /successor, with an Idempotency-Key', async () => {
    serveSeededState()
    mount()
    await waitFor(() => clientRow(CEMENTRA_NAME))
    await selectClient(CEMENTRA)

    fireEvent.click(actionButton(SUCCESSOR_BUTTON, 'gate.md §3.8 creates one from this screen'))
    const form = openDialog()
    fireEvent.change(fieldControl(/رقم العقد/, form), { target: { value: 'CNT-2026-011-RENEWED' } })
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

    // A successor stays in the explicit series; the optional business number is sent
    // as its own field and never determines the lineage.
    expect(post?.body?.['client_id'], 'a successor may not restate the client').toBeUndefined()
    expect(post?.body?.['contract_number'], 'the successor carries an explicitly changed contract number').toBe('CNT-2026-011-RENEWED')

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

    fireEvent.click(actionButton(SUCCESSOR_BUTTON, 'gate.md §3.8 creates one from this screen'))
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

    fireEvent.click(actionButton(SUCCESSOR_BUTTON, 'gate.md §3.8 creates one from this screen'))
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
    expect(form.textContent ?? '').toContain('مشاركة العميل تُحدد بمحطة «ممثل العميل» في سلسلة الاعتماد')
    expect(within(form).queryByRole('checkbox', { name: /اعتماد العميل/ })).toBeNull()
    fireEvent.click(within(form).getByRole('button', { name: /حفظ/ }))

    const [put] = await waitFor(() => {
      const requests = callsTo('PUT', /^\/api\/commercial-contracts\//)
      if (requests.length === 0) throw new Error('the edit form sent nothing')
      return requests
    })
    expect(put?.path).toBe(`/api/commercial-contracts/${POTASH_C1}`)
    expect(put?.body?.['client_approval_enabled']).toBeUndefined()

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
    expect(put?.body?.['contract_number']).toBe('CNT-2027-002')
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
    ).toMatch(/بدأ سريانه|إصدار جديد/)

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

  /** `GET /api/clients` with the opt-in on the query string (`path` and `query` are recorded apart). */
  const widenedListCalls = () =>
    callsTo('GET', /^\/api\/clients$/).filter((call) => call.query.get('include_archived') === 'true')

  it('hides archived clients until «إظهار المؤرشفين» is ticked, which sends include_archived=true', async () => {
    serveSeededState()
    mount()
    await waitFor(() => clientRow(CEMENTRA_NAME))

    // The default list is what a picker may still offer: no archived row, and no
    // request that asked for one.
    expect(screen.queryByText(SHUTTERED_NAME), 'an archived client is on the default list').toBeNull()
    expect(widenedListCalls().length, 'the default list asked for archived rows').toBe(0)

    fireEvent.click(screen.getByLabelText(/إظهار المؤرشفين/))

    await waitFor(() =>
      expect(
        widenedListCalls().length,
        'ticking the toggle sent no GET /api/clients?include_archived=true — the screen filtered locally or not at all',
      ).toBeGreaterThan(0),
    )
    await waitFor(() => clientRow(SHUTTERED_NAME))
    // The row says it is archived, the way `archived_at` says it on the wire.
    expect(within(clientRow(SHUTTERED_NAME)).getByText('مؤرشف')).toBeTruthy()

    fireEvent.click(screen.getByLabelText(/إظهار المؤرشفين/))
    await waitFor(() => expect(screen.queryByText(SHUTTERED_NAME)).toBeNull())
  })

  it('restores an archived client through POST /clients/{id}/unarchive — INV-10 cuts both ways', async () => {
    serveSeededState()
    mount()
    await waitFor(() => clientRow(CEMENTRA_NAME))
    fireEvent.click(screen.getByLabelText(/إظهار المؤرشفين/))
    await waitFor(() => clientRow(SHUTTERED_NAME))
    await selectClient(SHUTTERED)

    // On an archived row the lifecycle control is the way BACK, and «أرشفة» alone is
    // not offered — archiving twice is not a move.
    fireEvent.click(actionButton(/إلغاء الأرشفة/, 'an archived client has no way back'))
    expect(screen.queryByRole('button', { name: /^أرشفة$/ })).toBeNull()
    confirmIfAsked()

    const [restore] = await waitFor(() => {
      const posts = callsTo('POST', /\/unarchive$/)
      if (posts.length === 0) throw new Error('the unarchive control sent nothing')
      return posts
    })
    expect(restore?.path).toBe(`/api/clients/${SHUTTERED_ID}/unarchive`)
    expect(idempotencyKeyOf(restore!)).toBeTruthy()
    expect(callsTo('POST', /\/archive$/), 'the way back went out as an archive').toHaveLength(0)
    expect(calls.filter((call) => call.method === 'DELETE')).toHaveLength(0)

    // The list is re-read from the server after the write, never patched locally.
    await waitFor(() => expect(widenedListCalls().length).toBeGreaterThan(1))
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

  it('puts a 409 ClientCodeExists on the code field, keeps the form open, and clears it on reopen (E2E-003)', async () => {
    serveSeededState()
    const message = 'رمز العميل «CL-01» مستخدم من قبل لعميل آخر (بما فيها العملاء المؤرشفون)'
    serve('POST', /^\/api\/clients$/, () => ({
      status: 409,
      body: {
        code: 'ClientCodeExists',
        message_ar: message,
        message_en: 'client code "CL-01" is already used by another client (archived ones included)',
        details: { code: 'CL-01' },
        trace_id: '01JTRACE00000000000000409',
      },
    }))
    mount()
    await waitFor(() => clientRow(CEMENTRA_NAME))

    fireEvent.click(actionButton(/عميل جديد/, '§4 gives A-1 POST /clients'))
    const form = openDialog()
    fireEvent.change(fieldControl(/الرمز/, form), { target: { value: 'CL-01' } })
    fireEvent.change(fieldControl(/الاسم بالعرب/, form), { target: { value: 'عميل مكرر' } })
    fireEvent.click(within(form).getByRole('button', { name: /حفظ/ }))

    await waitFor(() =>
      expect(
        fieldOf(fieldControl(/الرمز/, openDialog())).textContent,
        'the duplicate-code refusal did not land on the code field',
      ).toContain(message),
    )
    expect(openDialog().textContent, 'the generic server error is what the user was shown').not.toContain('حدث خطأ غير متوقع')

    fireEvent.click(within(openDialog()).getByRole('button', { name: /إلغاء/ }))
    fireEvent.click(actionButton(/عميل جديد/, 'reopen'))
    expect(openDialog().textContent, 'the last attempt’s refusal greeted a fresh form').not.toContain(message)
  })

  it('edits the selected client\'s code and names with a full PUT that keeps status and tags', async () => {
    serveSeededState()
    serve('PUT', new RegExp(`^/api/clients/${CEMENTRA_ID}$`), (req) => ({ body: { ...CEMENTRA, ...req.body } }))
    mount()
    await waitFor(() => clientRow(CEMENTRA_NAME))
    fireEvent.click(clientRow(CEMENTRA_NAME))

    fireEvent.click(actionButton(/تعديل بيانات العميل/, 'A-1 offers no way to correct a client\'s code or name'))
    const form = openDialog()
    expect((fieldControl(/الرمز/, form) as HTMLInputElement).value, 'the dialog did not open on the current code').toBe('CL-01')
    fireEvent.change(fieldControl(/الرمز/, form), { target: { value: 'CL-11' } })
    fireEvent.change(fieldControl(/الاسم بالعرب/, form), { target: { value: 'سمنترا للإسمنت' } })
    fireEvent.click(within(form).getByRole('button', { name: /حفظ/ }))

    await waitFor(() => expect(callsTo('PUT', /^\/api\/clients\//), 'no PUT /clients/{id} went out').toHaveLength(1))
    const [put] = callsTo('PUT', /^\/api\/clients\//)
    expect(put?.path).toBe(`/api/clients/${CEMENTRA_ID}`)
    expect(put?.body, 'the PUT is a full replacement and must carry the untouched fields back').toEqual({
      code: 'CL-11',
      name_ar: 'سمنترا للإسمنت',
      name_en: 'Cementra Cement',
      tags: ['عميل استراتيجي'],
      status: 'active',
    })
    await waitFor(() => expect(screen.queryByRole('dialog'), 'the dialog stayed open after a saved edit').toBeNull())
  })

  it('puts a 409 ClientCodeExists from the edit on the code field (E2E-003)', async () => {
    serveSeededState()
    const message = 'رمز العميل «CL-02» مستخدم من قبل لعميل آخر (بما فيها العملاء المؤرشفون)'
    serve('PUT', new RegExp(`^/api/clients/${CEMENTRA_ID}$`), () => ({
      status: 409,
      body: { code: 'ClientCodeExists', message_ar: message, message_en: 'client code "CL-02" is already used', details: { code: 'CL-02' } },
    }))
    mount()
    await waitFor(() => clientRow(CEMENTRA_NAME))
    fireEvent.click(clientRow(CEMENTRA_NAME))

    fireEvent.click(actionButton(/تعديل بيانات العميل/, 'no edit control'))
    fireEvent.change(fieldControl(/الرمز/, openDialog()), { target: { value: 'CL-02' } })
    fireEvent.click(within(openDialog()).getByRole('button', { name: /حفظ/ }))

    await waitFor(() =>
      expect(fieldOf(fieldControl(/الرمز/, openDialog())).textContent, 'the refusal did not land on the code field').toContain(message),
    )
    expect(openDialog().textContent).not.toContain('حدث خطأ غير متوقع')
  })
})

// ── the first contract (POST /commercial-contracts) ─────────────────────────
//
// A chain has to start somewhere. Every client above already has one, so the fixture
// here adds a client the server has never seen a contract for — the state a brand-new
// client is in after «عميل جديد» — and the tests walk the only way out of it that does
// not go through a direct API call.

const NEWCO_ID = '01JCLIENT0000000000000CL9'
const NEWCO_NAME = 'شركة البترول الوطنية'

const NEWCO: ClientRow = {
  ...CEMENTRA,
  id: NEWCO_ID,
  code: 'CL-09',
  name_ar: NEWCO_NAME,
  name_en: 'National Petroleum',
  tags: [],
  status: 'active',
  created_at: '2026-09-18T09:00:00.000Z',
}

/** The seeded state plus a client with an EMPTY chain (`chains` has no entry for it). */
function serveSeededStateWithNewClient() {
  serveSeededState()
  serve('GET', /^\/api\/clients$/, { body: listOf([...CLIENT_ROWS, NEWCO]) })
}

/** The 409 `withOverlapMapped` answers when the `(client_id, code)` range collides. */
const OVERLAP_CONFLICT = {
  code: 'DatedRangeOverlap',
  message_ar: 'يتداخل هذا الإصدار مع إصدار آخر من العقد نفسه',
  message_en: 'commercial contract CNT-2026-052 overlaps another version of the same code',
  details: { table: 'commercial_contract' },
  trace_id: '01JTRACE00000000000000023',
}

const isDisabled = (el: HTMLElement) => (el as HTMLButtonElement).disabled

/** The create control, or `undefined` — its ABSENCE is what half the cases assert. */
const createButton = () => screen.queryAllByRole('button', { name: /إنشاء عقد/ })[0]

const openCreateForm = () => {
  fireEvent.click(actionButton(/إنشاء عقد/, 'a client with no contract needs a way to get one'))
  return openDialog()
}

const contractPosts = () => callsTo('POST', /^\/api\/commercial-contracts$/)

describe('a client with no contract is offered «إنشاء عقد», and only then', () => {
  it('offers the create action and keeps edit and successor unavailable', async () => {
    serveSeededStateWithNewClient()
    mount()
    await waitFor(() => clientRow(NEWCO_NAME))
    await selectClient(NEWCO)

    // The empty chain is a fact the SERVER stated, not a loading gap: the button appears
    // once `GET /clients/{id}/commercial-contracts` has answered with no rows.
    await waitFor(() => expect(createButton(), 'no «إنشاء عقد» for a client with an empty chain').toBeTruthy())
    expect(cardTitled(/بيانات العقد/).textContent ?? '').toMatch(/لا يوجد عقد تجاري/)

    // There is nothing to edit and nothing to succeed. Both stay on screen, disabled,
    // so the reader learns the two routes exist before they have anything to use them on.
    expect(isDisabled(actionButton(/تعديل العقد/, 'the edit control is part of the card')), 'edit is enabled with no contract').toBe(true)
    expect(isDisabled(actionButton(SUCCESSOR_BUTTON, 'the successor control is part of the card')), 'successor is enabled with no contract').toBe(true)
    expect(mutations(), 'selecting a client with no contract sent a write').toHaveLength(0)
  })

  it('never offers a create action beside an existing chain — a renewal is a successor', async () => {
    serveSeededStateWithNewClient()
    mount()
    await waitFor(() => clientRow(CEMENTRA_NAME))

    // A live chain (Cementra), a future-dated one (Potash) and a single open row (JPMC):
    // none of them is a first contract, and a second «create» beside «إصدار جديد للعقد»
    // would be an invitation to start a second code where the timeline expects one chain.
    for (const client of [CEMENTRA, POTASH, JPMC]) {
      await selectClient(client)
      await waitFor(() => expect(versionItems().length).toBeGreaterThan(0))
      expect(createButton(), `«إنشاء عقد» is offered for ${client.name_ar}, which already has a contract`).toBeUndefined()
      expect(isDisabled(actionButton(SUCCESSOR_BUTTON, 'every chain can be succeeded'))).toBe(false)
    }
  })

  it('posts the whole first version to /commercial-contracts and re-reads the chain', async () => {
    serveSeededStateWithNewClient()
    mount()
    await waitFor(() => clientRow(NEWCO_NAME))
    await selectClient(NEWCO)
    await waitFor(() => expect(createButton()).toBeTruthy())
    const readsBefore = callsTo('GET', new RegExp(`^/api/clients/${NEWCO_ID}/commercial-contracts$`)).length

    const form = openCreateForm()
    fireEvent.change(fieldControl(/رقم العقد/, form), { target: { value: 'CNT-2026-052' } })
    fireEvent.change(fieldControl(/ساري من/, form), { target: { value: NEXT_MONTH_START } })
    fireEvent.click(within(form).getByRole('button', { name: /حفظ/ }))

    const [post] = await waitFor(() => {
      const posts = contractPosts()
      if (posts.length === 0) throw new Error('the first-contract form sent nothing')
      return posts
    })

    // `client_id` is the SELECTED client and never a field, `contract_number` is optional,
    // and the terms go out in full because there is no
    // predecessor to inherit from. The untouched ones are the schema's own defaults.
    expect(post?.body?.['client_id'], 'the contract was not created under the selected client').toBe(NEWCO_ID)
    expect(post?.body?.['contract_number']).toBe('CNT-2026-052')
    expect(post?.body?.['valid_from']).toBe(NEXT_MONTH_START)
    expect(post?.body?.['valid_to']).toBeNull()
    expect(post?.body?.['client_approval_enabled']).toBeUndefined()
    expect(post?.body?.['billable_default']).toBe(true)
    expect(post?.body?.['special_month_billing_face']).toBe('value')
    expect(post?.body?.['external_reverify_days']).toBe(90)
    expect(post?.body?.['status']).toBe('active')
    expect(post?.body?.['price_list_id']).toBeNull()
    expect(post?.body?.['effective_from'], 'a first contract has no predecessor to close').toBeUndefined()
    expect(post?.body?.['supersedes_commercial_contract_id']).toBeUndefined()
    expect(idempotencyKeyOf(post!), 'the create went out without an Idempotency-Key').toBeTruthy()

    // The server owns the chain: the mutation invalidates the list rather than splicing
    // the response in, and the refetched chain is what the card now describes.
    await waitFor(() =>
      expect(
        callsTo('GET', new RegExp(`^/api/clients/${NEWCO_ID}/commercial-contracts$`)).length,
        'the chain was not re-read after the contract was created',
      ).toBeGreaterThan(readsBefore),
    )
    await waitFor(() => expect(versionItems()).toHaveLength(1))
    expect(document.querySelector('.fixed.inset-0.z-50'), 'the form stayed open after a successful save').toBeNull()
    expect(within(cardTitled(/بيانات العقد/)).getAllByText(/CNT-2026-052/).length).toBeGreaterThan(0)
    expect(statValue(/عدد إصدارات/)).toBe('1')
    expect(versionItems()[0]!.textContent ?? '').toMatch(/إصدار .* → ساري/)

    // And the state machine moves on by itself: the create action is gone, and because
    // the row does not start until next month, the in-place edit is open and so is the
    // successor route — the same two controls every other client has, driven by the
    // same `current` / `started` the rest of the screen reads.
    expect(createButton(), '«إنشاء عقد» is still offered after the first contract landed').toBeUndefined()
    expect(isDisabled(actionButton(/تعديل العقد/, 'a future-dated first contract is editable in place'))).toBe(false)
    expect(isDisabled(actionButton(SUCCESSOR_BUTTON, 'a first contract can be succeeded'))).toBe(false)
    expect(cardTitled(/بيانات العقد/).textContent ?? '').not.toMatch(/مقفل/)
  })

  it('a first contract dated in the past is live at once — locked, successor only', async () => {
    serveSeededStateWithNewClient()
    mount()
    await waitFor(() => clientRow(NEWCO_NAME))
    await selectClient(NEWCO)
    await waitFor(() => expect(createButton()).toBeTruthy())

    const form = openCreateForm()
    fireEvent.change(fieldControl(/رقم العقد/, form), { target: { value: 'CNT-2026-052' } })
    fireEvent.change(fieldControl(/ساري من/, form), { target: { value: MONTH_START } })
    fireEvent.click(within(form).getByRole('button', { name: /حفظ/ }))

    // There is no "activation" step and no draft state: `valid_from <= today()` is what
    // makes a version live, for a first version exactly as for a successor. A contract
    // back-dated to the start of the month is already pricing this month, so it gets the
    // same DS-59 treatment as Cementra's — dated terms are «مقفلة», label edit on, successor on.
    await waitFor(() => expect(contractPosts()).toHaveLength(1))
    await waitFor(() => expect(versionItems()).toHaveLength(1))
    expect(cardTitled(/بيانات العقد/).textContent ?? '').toMatch(/مقفل/)
    expect(isDisabled(actionButton(/تعديل العقد/, 'the number label can be edited'))).toBe(false)
    expect(isDisabled(actionButton(SUCCESSOR_BUTTON, 'a started first contract is amended by a successor'))).toBe(false)
    expect(createButton()).toBeUndefined()
  })

  it('creates a first contract without an optional contract number', async () => {
    serveSeededStateWithNewClient()
    mount()
    await waitFor(() => clientRow(NEWCO_NAME))
    await selectClient(NEWCO)
    await waitFor(() => expect(createButton()).toBeTruthy())

    const form = openCreateForm()
    fireEvent.change(fieldControl(/ساري من/, form), { target: { value: NEXT_MONTH_START } })
    fireEvent.click(within(form).getByRole('button', { name: /حفظ/ }))

    // The contract number is an optional business label; a numberless contract is
    // still a valid first version and will be labeled by client and start date.
    const [post] = await waitFor(() => {
      const posts = contractPosts()
      if (posts.length === 0) throw new Error('the numberless first contract was not posted')
      return posts
    })
    expect(post?.body?.['contract_number']).toBeNull()
    await waitFor(() => expect(document.querySelector('.fixed.inset-0.z-50')).toBeNull())
  })

  it('refuses a start date that is missing, and an end date that does not follow it', async () => {
    serveSeededStateWithNewClient()
    mount()
    await waitFor(() => clientRow(NEWCO_NAME))
    await selectClient(NEWCO)
    await waitFor(() => expect(createButton()).toBeTruthy())

    const form = openCreateForm()
    fireEvent.change(fieldControl(/رقم العقد/, form), { target: { value: 'CNT-2026-052' } })
    fireEvent.click(within(form).getByRole('button', { name: /حفظ/ }))

    // No `valid_from`, no contract: the date is the one required field with no default,
    // and a form that quietly filled in today would start pricing a month nobody agreed.
    expect(contractPosts(), 'a contract with no start date was posted').toHaveLength(0)
    expect(fieldOf(fieldControl(/ساري من/, openDialog())).textContent ?? '').toMatch(/تاريخ بدء السريان مطلوب/)

    // Half-open `[from, to)`: `valid_to` must be strictly after `valid_from`. The same
    // date on both ends is an empty range, and `refineValidRange` says so before the
    // database CHECK would.
    fireEvent.change(fieldControl(/ساري من/, form), { target: { value: NEXT_MONTH_START } })
    fireEvent.change(fieldControl(/حتى تاريخ/, form), { target: { value: NEXT_MONTH_START } })
    fireEvent.click(within(form).getByRole('button', { name: /حفظ/ }))
    expect(contractPosts(), 'an empty validity range was posted').toHaveLength(0)
    expect(openDialog().textContent ?? '').toMatch(/نصف مفتوح/)
  })

  it("shows the server's refusal inside the form and keeps the form open", async () => {
    serveSeededStateWithNewClient()
    serve('POST', /^\/api\/commercial-contracts$/, { status: 409, body: OVERLAP_CONFLICT })
    mount()
    await waitFor(() => clientRow(NEWCO_NAME))
    await selectClient(NEWCO)
    await waitFor(() => expect(createButton()).toBeTruthy())

    const form = openCreateForm()
    fireEvent.change(fieldControl(/رقم العقد/, form), { target: { value: 'CNT-2026-052' } })
    fireEvent.change(fieldControl(/ساري من/, form), { target: { value: NEXT_MONTH_START } })
    fireEvent.click(within(form).getByRole('button', { name: /حفظ/ }))

    // The screen cannot pre-empt a collision the server sees (a colleague created the
    // same code a moment ago). What the user needs is the server's Arabic message where
    // they are looking — in the form, with their input intact — not a closed dialogue
    // and a chain that still says «لا يوجد عقد».
    await waitFor(() => expect(contractPosts()).toHaveLength(1))
    await waitFor(() =>
      expect(screen.getAllByText(OVERLAP_CONFLICT.message_ar).length, 'the 409 came back and the user was not told').toBeGreaterThan(0),
    )
    const dialog = openDialog()
    expect((fieldControl(/رقم العقد/, dialog) as HTMLInputElement).value, 'the refusal wiped the form').toBe('CNT-2026-052')
    expect(createButton(), 'the create action vanished although nothing was created').toBeTruthy()
    expect(versionItems, 'the timeline claims a version the server refused').toThrow()
  })
})

// ── the two references: a price-list picker, and a template with no entity yet ──
//
// `commercial_contract.price_list_id` is an FK to `price_list(id)` (0102), so the box
// that used to take any string was a box for a pointer the database would refuse. The
// picker offers the lists of the contract's OWN chain — the only ones the estate has for
// it — by CODE, and posts the id. `invoice_template_id` has no table, no endpoint and no
// seed anywhere in the repository (B-2's template preview is a later phase), so there is
// nothing to pick from and the field is rendered read-only with the phase said out loud,
// exactly as the holiday face is. The three dialogues share one terms block, so every
// case here is a statement about all three.

/** The price-list combobox inside the open dialogue. */
const priceListPicker = (root: HTMLElement) =>
  within(root).getByRole('combobox', { name: 'قائمة الأسعار' }) as HTMLInputElement

/** Open the picker's list and return the option labels on offer. */
function openPriceListOptions(root: HTMLElement): string[] {
  fireEvent.focus(priceListPicker(root))
  // Scoped to the picker's own listbox: the toolbar's native status `<select>` has
  // `option`s of its own.
  return within(screen.getByRole('listbox')).queryAllByRole('option').map((option) => option.textContent ?? '')
}

function choosePriceList(root: HTMLElement, code: RegExp) {
  fireEvent.focus(priceListPicker(root))
  fireEvent.click(screen.getByRole('option', { name: code }))
}

const clearPriceList = (root: HTMLElement) =>
  fireEvent.click(within(root).getByRole('button', { name: 'مسح الاختيار' }))

/** No dialogue may still offer a raw-id text box for either reference. */
function expectNoRawIdInputs(root: HTMLElement) {
  const rawIdLabels = Array.from(root.querySelectorAll('label')).filter((label) =>
    /معرّف قائمة الأسعار|معرّف قالب الفاتورة/.test(label.textContent ?? ''),
  )
  expect(rawIdLabels, 'a dialogue still asks for a raw identifier').toHaveLength(0)
}

/** The read-only template face inside the dialogue: its `<Field>` wrapper. */
function templateFace(root: HTMLElement): HTMLElement {
  const label = Array.from(root.querySelectorAll('label')).find((candidate) =>
    /قالب الفاتورة/.test(candidate.textContent ?? ''),
  )
  if (!label) throw new Error('the dialogue has no «قالب الفاتورة» face at all')
  return fieldOf(label)
}

describe('the price list is picked by code from the chain, and posted as its id', () => {
  it('offers the chain’s lists by code with their status, never the raw ids (edit)', async () => {
    serveSeededState()
    mount()
    await waitFor(() => clientRow(POTASH_NAME))
    await selectClient(POTASH)

    fireEvent.click(actionButton(/تعديل/, 'a future-dated contract is editable in place'))
    const form = openDialog()
    expectNoRawIdInputs(form)

    // Potash's contract points at nothing yet, and the picker says so in words.
    const picker = priceListPicker(form)
    await waitFor(() => expect(picker.disabled, 'the picker never finished loading').toBe(false))
    expect(picker.value).toBe('')
    expect(picker.placeholder).toMatch(/غير مسندة/)

    // The one list the estate holds for THIS chain, by code and status — the ULID is
    // what the payload carries, not what a project manager recognises a rate card by.
    const offered = openPriceListOptions(form)
    expect(offered.some((text) => /أسعار البوتاس ٢٠٢٧/.test(text) && /مسودة/.test(text)), `the picker offers ${offered}`).toBe(true)
    expect(offered.some((text) => text.includes(PL_POTASH)), 'the picker shows the raw id as a label').toBe(false)
    expect(offered.some((text) => /أسعار سمنترا/.test(text)), 'the picker offers another client’s lists').toBe(false)

    // The read was scoped by version: `?contract=` names Potash's row (and, earlier,
    // Cementra's — the screen selects the first client on mount), never a bare call and
    // never JPMC, whom nobody selected.
    const contracts = callsTo('GET', /^\/api\/price-lists$/).map((call) => call.query.get('contract'))
    expect(contracts).toContain(POTASH_C1)
    expect(contracts, 'price lists were read for a contract outside any selected chain').not.toContain(JPMC_C1)
    expect(contracts.every((contract) => !!contract), 'a bare GET /price-lists went out (422 on the server)').toBe(true)
  })

  it('submits the chosen list’s id in the whole-row PUT (edit)', async () => {
    serveSeededState()
    mount()
    await waitFor(() => clientRow(POTASH_NAME))
    await selectClient(POTASH)

    fireEvent.click(actionButton(/تعديل/, 'a future-dated contract is editable in place'))
    const form = openDialog()
    await waitFor(() => expect(priceListPicker(form).disabled).toBe(false))
    choosePriceList(form, /أسعار البوتاس ٢٠٢٧/)
    expect(priceListPicker(form).value, 'the picker does not show the human price-list label').toBe('أسعار البوتاس ٢٠٢٧')
    fireEvent.click(within(form).getByRole('button', { name: /حفظ/ }))

    const [put] = await waitFor(() => {
      const requests = callsTo('PUT', /^\/api\/commercial-contracts\//)
      if (requests.length === 0) throw new Error('the edit form sent nothing')
      return requests
    })
    expect(put?.body?.['price_list_id'], 'the code went out where the id belongs').toBe(PL_POTASH)
    // Untouched, and there is nothing to touch it with: the template passes through as saved.
    expect(put?.body?.['invoice_template_id']).toBeNull()
  })

  it('shows a saved list as its code, and sends it back unchanged when nothing else is touched (edit)', async () => {
    serveSeededState()
    serve('GET', new RegExp(`^/api/clients/${POTASH_ID}/commercial-contracts$`), {
      body: listOf([{ ...POTASH_CONTRACT, price_list_id: PL_POTASH, invoice_template_id: TPL_CEM }]),
    })
    serve('GET', /^\/api\/invoice-templates(\?.*)?$/, {
      body: listOf([{
        id: TPL_CEM,
        legal_entity_id: 'TAJWAL',
        series_id: '01ITSERIES000000000CEM1',
        name_ar: 'قالب سمنترا',
        commercial_contract_id: POTASH_C1,
        layout: {},
        valid_from: '2026-01-01',
        valid_to: null,
        created_by: null,
        created_at: '2026-01-01T00:00:00Z',
      }]),
    })
    mount()
    await waitFor(() => clientRow(POTASH_NAME))
    await selectClient(POTASH)

    fireEvent.click(actionButton(/تعديل/, 'a future-dated contract is editable in place'))
    const form = openDialog()
    // The saved pointer resolves to the human price-list label once the chain's lists arrive;
    // its business code remains the option hint, not the primary input text.
    await waitFor(() => expect(priceListPicker(form).value).toBe('أسعار البوتاس ٢٠٢٧'))
    expect(form.textContent ?? '', 'the raw price-list id is on screen').not.toContain(PL_POTASH)
    await waitFor(() => expect(templateFace(form).textContent ?? '').toContain('قالب سمنترا'))
    expect(templateFace(form).textContent ?? '').not.toContain(TPL_CEM)
    expect(templateFace(form).querySelector('input, select'), 'the template face is still editable').toBeNull()

    fireEvent.click(within(form).getByRole('button', { name: /حفظ/ }))
    const [put] = await waitFor(() => {
      const requests = callsTo('PUT', /^\/api\/commercial-contracts\//)
      if (requests.length === 0) throw new Error('the edit form sent nothing')
      return requests
    })
    // A full-replacement PUT with the pointers exactly as saved — resolving an id to a
    // label for display must never turn into a change on the way back.
    expect(put?.body?.['price_list_id']).toBe(PL_POTASH)
    expect(put?.body?.['invoice_template_id']).toBe(TPL_CEM)
  })

  it('clearing the selection sends null, not an empty string (edit)', async () => {
    serveSeededState()
    serve('GET', new RegExp(`^/api/clients/${POTASH_ID}/commercial-contracts$`), {
      body: listOf([{ ...POTASH_CONTRACT, price_list_id: PL_POTASH }]),
    })
    mount()
    await waitFor(() => clientRow(POTASH_NAME))
    await selectClient(POTASH)

    fireEvent.click(actionButton(/تعديل/, 'a future-dated contract is editable in place'))
    const form = openDialog()
    await waitFor(() => expect(priceListPicker(form).value).toBe('أسعار البوتاس ٢٠٢٧'))
    clearPriceList(form)
    expect(priceListPicker(form).value).toBe('')
    fireEvent.click(within(form).getByRole('button', { name: /حفظ/ }))

    const [put] = await waitFor(() => {
      const requests = callsTo('PUT', /^\/api\/commercial-contracts\//)
      if (requests.length === 0) throw new Error('the edit form sent nothing')
      return requests
    })
    // `price_list_id: id.nullable()` — «غير مسندة» is `null` on the wire. `''` would fail
    // `id.min(1)` at the schema, and the form validates with that schema before sending.
    expect(put?.body?.['price_list_id']).toBeNull()
    expect('price_list_id' in (put?.body ?? {}), 'the pointer was dropped from a full-replacement PUT').toBe(true)
  })

  it('opens the successor on the predecessor’s list by code, offers the whole chain, and diffs by id', async () => {
    serveSeededState()
    mount()
    await waitFor(() => clientRow(CEMENTRA_NAME))
    await selectClient(CEMENTRA)

    fireEvent.click(actionButton(SUCCESSOR_BUTTON, 'gate.md §3.8 creates one from this screen'))
    const form = openDialog()
    expectNoRawIdInputs(form)
    // The live version points at PL_2026 → shown as a named picker option with its code hint.
    await waitFor(() => expect(priceListPicker(form).value).toBe('أسعار سمنترا ٢٠٢٦'))

    // Every list of the chain is on offer — the 2025 one under the superseded version,
    // the 2026 one and the 2027 draft under the live one — each with its status and the
    // version it hangs under, so a renewal can be pointed at next year's rates.
    const offered = openPriceListOptions(form)
    expect(offered.some((text) => /أسعار سمنترا ٢٠٢٥/.test(text) && /مستبدلة/.test(text))).toBe(true)
    expect(offered.some((text) => /أسعار سمنترا ٢٠٢٦/.test(text) && /سارية/.test(text))).toBe(true)
    expect(offered.some((text) => /أسعار سمنترا ٢٠٢٧/.test(text) && /مسودة/.test(text))).toBe(true)
    expect(offered.some((text) => /أسعار البوتاس/.test(text)), 'another client’s list is on offer').toBe(false)
    const contracts = new Set(callsTo('GET', /^\/api\/price-lists$/).map((call) => call.query.get('contract')))
    expect(contracts, 'the picker did not read every version of the chain').toEqual(new Set([CEM_V1, CEM_V2]))

    fireEvent.click(screen.getByRole('option', { name: /أسعار سمنترا ٢٠٢٧/ }))
    fireEvent.change(fieldControl(/اعتبار|ساري من/, form), { target: { value: NEXT_MONTH_START } })
    fireEvent.click(within(form).getByRole('button', { name: /حفظ/ }))

    const [post] = await waitFor(() => {
      const posts = callsTo('POST', /\/successor$/)
      if (posts.length === 0) throw new Error('the successor form sent nothing')
      return posts
    })
    // The changed field, as an id; the template was not changed and so is not named.
    expect(post?.body?.['price_list_id']).toBe(PL_2027_DRAFT)
    expect(post?.body?.['invoice_template_id']).toBeUndefined()
  })

  it('clearing the predecessor’s list on a successor sends an explicit null', async () => {
    serveSeededState()
    mount()
    await waitFor(() => clientRow(CEMENTRA_NAME))
    await selectClient(CEMENTRA)

    fireEvent.click(actionButton(SUCCESSOR_BUTTON, 'gate.md §3.8 creates one from this screen'))
    const form = openDialog()
    await waitFor(() => expect(priceListPicker(form).value).toBe('أسعار سمنترا ٢٠٢٦'))
    clearPriceList(form)
    fireEvent.change(fieldControl(/اعتبار|ساري من/, form), { target: { value: NEXT_MONTH_START } })
    fireEvent.click(within(form).getByRole('button', { name: /حفظ/ }))

    const [post] = await waitFor(() => {
      const posts = callsTo('POST', /\/successor$/)
      if (posts.length === 0) throw new Error('the successor form sent nothing')
      return posts
    })
    // `price_list_id: id.nullable().optional()` — absent means «inherit the predecessor's»,
    // `null` means «un-assign». Clearing is the second, and it counts as the one changed
    // field the successor schema demands.
    expect(post?.body?.['price_list_id']).toBeNull()
  })

  it('the first-contract form has no lists to offer and says why, and still saves with null', async () => {
    serveSeededStateWithNewClient()
    mount()
    await waitFor(() => clientRow(NEWCO_NAME))
    await selectClient(NEWCO)
    await waitFor(() => expect(createButton()).toBeTruthy())

    const form = openCreateForm()
    expectNoRawIdInputs(form)
    // A price list hangs under a contract VERSION ROW, and this one does not exist yet:
    // there is nothing the server could list, and the screen must not ask it for
    // `?contract=` of a contract with no id. The picker is inert, and the hint names the
    // way round (A-4, then assign).
    const picker = priceListPicker(form)
    expect(picker.disabled, 'the picker offers a choice that cannot exist yet').toBe(true)
    expect(picker.placeholder).toMatch(/لا قوائم بعد/)
    expect(form.textContent ?? '').toMatch(/بعد حفظ العقد/)
    const reads = callsTo('GET', /^\/api\/price-lists$/)
    expect(reads.every((call) => !!call.query.get('contract')), 'a bare GET /price-lists went out for the contract that does not exist yet').toBe(true)
    expect(reads.every((call) => [CEM_V1, CEM_V2].includes(call.query.get('contract') ?? '')), 'price lists were read for something other than the mount-selected chain').toBe(true)
    expect(templateFace(form).textContent ?? '').toMatch(/غير مسند/)

    fireEvent.change(fieldControl(/رقم العقد/, form), { target: { value: 'CNT-2026-052' } })
    fireEvent.change(fieldControl(/ساري من/, form), { target: { value: NEXT_MONTH_START } })
    fireEvent.click(within(form).getByRole('button', { name: /حفظ/ }))
    const [post] = await waitFor(() => {
      const posts = contractPosts()
      if (posts.length === 0) throw new Error('the first-contract form sent nothing')
      return posts
    })
    expect(post?.body?.['price_list_id']).toBeNull()
    expect(post?.body?.['invoice_template_id']).toBeNull()
  })

  it('a chain with no lists yet leaves the picker usable and the form saveable', async () => {
    serveSeededState()
    // JPMC's fixture row inherits Cementra's pointer through the spread; here it points
    // at nothing, which is what a chain with no lists looks like.
    serve('GET', new RegExp(`^/api/clients/${JPMC_ID}/commercial-contracts$`), {
      body: listOf([{ ...JPMC_CONTRACT, price_list_id: null }]),
    })
    mount()
    await waitFor(() => clientRow('شركة مناجم الفوسفات الأردنية'))
    await selectClient(JPMC)

    fireEvent.click(actionButton(SUCCESSOR_BUTTON, 'every chain can be succeeded'))
    const form = openDialog()
    const picker = priceListPicker(form)
    await waitFor(() => expect(picker.disabled).toBe(false))
    // An empty answer is a fact about THIS chain, said as such — not «no results».
    const offered = openPriceListOptions(form)
    expect(offered).toHaveLength(0)
    expect(screen.getByRole('listbox').textContent ?? '').toMatch(/لا توجد قوائم أسعار لهذا العقد بعد/)

    fireEvent.change(fieldControl(/اعتبار|ساري من/, form), { target: { value: NEXT_MONTH_START } })
    pressFlag(/فوترة افتراضية/, form)
    fireEvent.click(within(form).getByRole('button', { name: /حفظ/ }))
    await waitFor(() => expect(callsTo('POST', /\/successor$/)).toHaveLength(1))
  })

  it('a refused list read is shown on the field and the saved pointer survives it', async () => {
    serveSeededState()
    serve('GET', /^\/api\/price-lists$/, { status: 403, body: { ...PERMISSION_DENIED, message_en: 'this action requires one of: org.price_list.read', details: { required: ['org.price_list.read'] } } })
    serve('GET', new RegExp(`^/api/clients/${POTASH_ID}/commercial-contracts$`), {
      body: listOf([{ ...POTASH_CONTRACT, price_list_id: PL_POTASH }]),
    })
    mount()
    await waitFor(() => clientRow(POTASH_NAME))
    await selectClient(POTASH)

    fireEvent.click(actionButton(/تعديل/, 'a future-dated contract is editable in place'))
    const form = openDialog()
    // `org.price_list.read` is a separate code from `org.commercial_contract.update`
    // (`api/test/authz/matrix.ts`): a user may edit the contract and be refused the
    // lists. The refusal lands on the field it is about, in the server's words.
    await waitFor(() => expect(form.textContent ?? '').toContain(PERMISSION_DENIED.message_ar))
    // The picker cannot resolve the saved id to a catalogue row, so it shows a human
    // saved-list summary; opening the picker exposes the id as its labeled hint, and a
    // save carries it through unchanged.
    await waitFor(() => expect(priceListPicker(form).value).toBe('قائمة أسعار محفوظة'))
    expect(openPriceListOptions(form).some((text) => text.includes(PL_POTASH))).toBe(true)
    fireEvent.click(within(form).getByRole('button', { name: /حفظ/ }))
    const [put] = await waitFor(() => {
      const requests = callsTo('PUT', /^\/api\/commercial-contracts\//)
      if (requests.length === 0) throw new Error('the edit form sent nothing')
      return requests
    })
    expect(put?.body?.['price_list_id'], 'a read the user was refused erased the contract’s pointer').toBe(PL_POTASH)
  })
})
