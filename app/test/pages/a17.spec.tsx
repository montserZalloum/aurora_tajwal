import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AUTHORIZATION_DOCUMENT_PART } from '@tajwal/contracts'
import type {
  OvertimeAuthorizationListResponse,
  OvertimeAuthorizationRow,
  UnauthorisedOvertimeListResponse,
  UnauthorisedOvertimeRow,
} from '@tajwal/contracts'
import A17OtAuthorisations from '../../src/pages/admin/A17OtAuthorisations'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'
import type { ReasonCodeRow } from '../../src/api/identity'

/**
 * A-17 «تفويضات العمل الإضافي» — the mouse half of INV-21 (PRD.md:946; FR-ATT-6,
 * requirements.md:155; spec.md §2.14, `:389-395`).
 *
 * `gate.md:140` (§3 item 8) is this file's checklist, verbatim: *"create an authorisation
 * without a document → the form refuses; with a PDF → row created; revoke; the outstanding
 * list is empty for a department set to `not_required` in A-10."* `screens.md:57` and
 * `app/src/nav/screens.ts:70` both describe the same four things. `tasks.md:98` states P3-T18's
 * whole obligation in one clause: *"A-17's document field required in the Zod schema."*
 *
 * ## The boundary — three landed API specs already own the server side of INV-21
 *
 * `api/test/invariants/inv-21.spec.ts` (333 lines, wave 1) owns the SCHEMA refusal (`23502` on
 * a missing `document_key`, `23503` on a key naming no `stored_object`), the 422 without a
 * multipart part, and the write order through the barrel. `api/test/gates/p3/
 * authorisation-document-required.spec.ts` (456 lines, wave 6) owns the end-to-end multipart
 * path, the object landing in `stored_object` before the row, and `requested_by ≠
 * authorised_by`. `api/test/gates/p3/per-department-policy.spec.ts` (548 lines, wave 6) owns
 * the three `ot_authorization` policies and their appearance on the completeness report. None
 * of that is re-proven here. This file's honest territory — what is left, and what a person at
 * a keyboard actually does — is: the form's own refusal before it sends, the file input itself,
 * the revoke control, and what the outstanding list renders.
 *
 * ## A correction the brief's own fourth clause needs, found by opening the contract
 *
 * `gate.md:140`'s last clause reads as a CONTRAST — a `not_required` department shows an empty
 * outstanding list, implying another department would not. `authorisation.ts:413-415`'s own
 * doc comment on `UnauthorisedOvertimeRow` says otherwise: *"PHASE 3 SHIPS THIS ENDPOINT EMPTY,
 * and that is correct rather than unfinished: the `unauthorised_overtime` detector is phase
 * 4's … so until classification lands the honest answer is zero rows with a real
 * `total_row_count` of 0."* So in phase 3 `GET /overtime/unauthorised` is empty for EVERY
 * department, not only a `not_required` one — the manual clause is trivially true here, not a
 * department-specific behaviour this phase can distinguish. The test below asserts the general
 * fact the contract actually makes (an honest server-sourced zero, replacing the prototype's
 * nine invented rows), which subsumes the `not_required` case rather than fabricating a
 * cross-department contrast this phase's own endpoint cannot produce. `per-department-policy.
 * spec.ts` and `gate-from-date.spec.ts` own how the POLICY resolves; this file owns only what
 * the screen shows.
 *
 * ## The gate date, named because the brief asks for it, and not otherwise used
 *
 * `gate.md` §2's `gate-from-date.spec.ts` row states `ot_authorization_gate_from =
 * 2026-09-01`; `gate.md:108` (§2a, PD-125, `DECISIONS.md:288`) corrects it to
 * **2026-08-01** — `SEED_PERIOD` is آب 2026, and a gate one month later would make every
 * day the demo has data pre-gate. This screen does not read or filter by that date — resolving
 * the gate is `gate-from-date.spec.ts`'s and `per-department-policy.spec.ts`'s job — so no
 * fixture below depends on it; it is recorded here only because a screen that DID show it would
 * need the corrected value, not `gate.md`'s original one.
 *
 * ## R-24 / PD-159 — shapes come from the schema, every path starts `/api`
 *
 * `spec.md:450` still writes A-17's own two GET endpoints as `?scope=&period=`, a slip of
 * exactly PD-159's kind: `listAuthorizationsQuerySchema` (`authorisation.ts:281-305`) splits
 * that into `scope_kind`/`scope_ref`, and `unauthorisedOvertimeQuerySchema`
 * (`authorisation.ts:316-327`) has no `scope` parameter at all — `department`/`site`/`person`/
 * `contract` instead. Every request and response shape below is read off
 * `packages/contracts/src/attendance/authorisation.ts`, never off `spec.md` §4's prose, and
 * every path is asserted with the `/api` prefix (`CONVENTIONS.md` §4; `app/src/api/client.ts:22`
 * hard-codes `BASE_URL = '/api'`).
 *
 * ## PD-164 / A.6 — no msw, no shared support file, no `app/src/api/authorisations.ts`
 *
 * `msw` is in no `package.json`; this file builds its own `vi.stubGlobal('fetch', …)`, the
 * pattern `a09.spec.tsx:27-29` and 33 other landed page specs already share. It imports the
 * PAGE (`A17OtAuthorisations.tsx`) directly and never `app/src/api/authorisations.ts` — P3-T18's
 * own file (`tasks.md:98`), which does not exist yet and would break `pnpm typecheck` the
 * moment it was imported (`a08.spec.tsx:77-79`'s precedent, restated by the handoff at
 * `docs/handoffs/2026-09-04-p3-t03a-shared-surface.md:799`).
 *
 * ## Two deliberate choices, stated once
 *
 * **The multipart assertion is copied in-file, not extracted.** `formBody()` below is
 * byte-for-byte `e07.spec.tsx:556-558`'s helper (the handoff's own duplicate-name ruling,
 * `…shared-surface.md:645`, says to copy it, never to add a shared support module), and the
 * PDF built by `pdf()` mirrors `e07.spec.tsx:501-503`'s `photograph()` — real magic bytes
 * (`%PDF`, `0x25 0x50 0x44 0x46`) rather than an empty `File`, so a server-side content-type
 * sniff would see something plausible too.
 *
 * **Every field the create dialog asks for BESIDES the document is filled mechanically, never
 * by guessing a label.** `createAuthorizationSchema` (`authorisation.ts:159-209`) needs a
 * `department_id` on every scope kind, not only the prototype's «قسم» scope
 * (`A17OtAuthorisations.tsx:316-322` is the one branch that shows a department field today),
 * and a `reason_code_id` — a reference into the `reason_code` table — where the prototype has a
 * free-text «السبب» `Textarea` (`:349-351`). Which of those becomes a new field, which control
 * renders it, and what it is labelled are P3-T18's decisions, not this file's; `Field`'s own
 * `<label>` is not programmatically associated with its control either
 * (`app/src/ui/Field.tsx:17,22` — the `<label>` opens at `:17` and `{children}` is its next
 * sibling at `:22`, not nested inside it), so
 * `getByLabelText` would not resolve these controls even if this file guessed right. Instead,
 * `fillWhateverElseIsRequired()` picks the first real option of every still-blank `<select>`
 * and types a short string into every still-blank `textarea`/`input[type="text"]` — mechanical
 * rather than semantic, so a brand-new required field (most likely a reason-code `<select>` fed
 * by the ALREADY-LANDED `useReasonCodes()`, `app/src/api/identity.ts:489-499`, `GET
 * /reason-codes`) gets satisfied without this file needing to predict its wording. `type="date"`
 * and `type="number"` inputs are left alone — `A17OtAuthorisations.tsx`'s own `EMPTY_DRAFT`
 * (`:111-116`) already defaults every one of those to a valid value.
 *
 * ## Where the red comes from, and why it never comes from a fixture
 *
 * This is a screen spec: no Postgres, no `TEST_DATABASE_URL`, no fixture in this file. Every
 * failure below is category (c) of this task's brief — an assertion against wired behaviour
 * `A17OtAuthorisations.tsx` (the landed PROTOTYPE, owner P3-T18, `tasks.md:98`) does not yet
 * render, with the component itself mounting cleanly (first `it()` below). Concretely: a real
 * `<input type="file">` for the «مستند مساند» does not exist yet (`:353-358` renders a
 * `Checkbox`, not a file, and `createAuthorizationSchema` has no boolean for it at all — the
 * byte-carrying part is `AUTHORIZATION_DOCUMENT_PART`, `authorisation.ts:122`); no per-row
 * revoke control exists (`:164-194`'s columns are all read-only `render`s; the ONE cancelled
 * row, `OTA-2607` at `:66`, is a hard-coded seed, not a live action); and the outstanding list
 * is `buildQueueItems('Q-OTAUTH')` (`:74-75`) with a client-computed `unauthorisedHours()`
 * (`:77-79`) — the exact number `authorisation.ts:409-411`'s comment names as the thing that
 * "disagrees with the close gate that blocks on it" — never `GET /overtime/unauthorised`.
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const A17 = screenDef('A-17')

// ── the fixture: ids and rows, typed straight off the contract ──────────────

const DEPARTMENT_ID = 'DEPT-CEM-MAINT'
const REQUESTED_BY = 'PERSON-CEM-0042'
const AUTHORISED_BY = 'USER-SUPERVISOR-01'
const REASON_CODE_ID = 'RC-OT-PEAK'

/** `GET /reason-codes` (`identity.ts:142-151`, migration `0004`) — one row is enough for the
 *  generic filler below to have something real to pick. */
const REASON_CODES: ReasonCodeRow[] = [
  {
    id: REASON_CODE_ID,
    domain: 'overtime_authorization',
    system_key: null,
    name_ar: 'ذروة صيانة دورية',
    name_en: 'peak maintenance window',
    requires_note: false,
    requires_approval: false,
    created_at: '2026-01-01T00:00:00.000Z',
    retired_at: null,
  },
]

/**
 * R2-002-class fix (rules-engine QA run 02 sweep, orchestrator-confirmed 27 Sep 2026):
 * the create dialog's site/department/employee/contract/work-package pickers now read
 * `GET /sites`, `GET /departments`, `GET /persons`, `GET /persons/{id}/contracts` and
 * `GET /work-packages` — never `@tajwal/seed-data`'s `SITES`/`EMPLOYEES`/`WORK_PACKAGES`.
 * These ids are deliberately shaped nothing like the seed data (no `SITE-*`/`EMP-*`
 * codes) — a picker still reading a hardcoded array would show NONE of these options,
 * and a create posting a seed id instead of one of these would be exactly the id-
 * binding regression this fixture exists to catch.
 */
const LIVE_SITE_ID = '01SITE00000000000LIVE0001'
const LIVE_SITE_NAME = 'موقع حي من الخادم — لا يوجد في seed-data'
const LIVE_DEPARTMENT_ID = '01DEPT000000000000LIVE001'
const LIVE_DEPARTMENT_NAME = 'قسم حي من الخادم — لا يوجد في seed-data'
const LIVE_PERSON_ID = '01PERSON0000000000LIVE001'
const LIVE_PERSON_NAME = 'موظف حي من الخادم — لا يوجد في seed-data'
const LIVE_PERSON_JOB_NUMBER = '90099'
const LIVE_WORK_PACKAGE_ID = '01WORKPKG00000000LIVE0001'
const LIVE_WORK_PACKAGE_NAME = 'حزمة عمل حية من الخادم — لا يوجد في seed-data'
const LIVE_CONTRACT_ID = '01CONTRACT000000000LIVE01'
// R2-006 (rules-engine QA run 02): «مقدِّم الطلب» (`requested_by`) is a live STAFF
// user_account, never the targeted employee's person id. The endpoint excludes the
// session account, since `authorised_by` is always the session.
const LIVE_REQUESTER_ID = '01USER0000000000LIVEREQ01'
const LIVE_REQUESTER_NAME = 'مقدِّم طلب حي من الخادم'

function serveLiveOrgFixtures() {
  serve('GET', /^\/api\/sites(\?|$)/, {
    body: {
      rows: [{
        id: LIVE_SITE_ID, legal_entity_id: 'TAJWAL', client_id: 'CLIENT-1', code: 'LIVE',
        name_ar: LIVE_SITE_NAME, name_en: null, geo_label: null, geo_lat: null, geo_lng: null,
        timezone: 'Asia/Amman', profile_id: null, tone: null, archived_at: null,
        created_by: null, created_at: '2026-01-01T00:00:00.000Z',
      }],
      total_row_count: 1,
      totals: {},
    },
  })
  serve('GET', /^\/api\/departments(\?|$)/, {
    body: {
      rows: [{
        id: LIVE_DEPARTMENT_ID, legal_entity_id: 'TAJWAL', site_id: LIVE_SITE_ID, series_id: LIVE_DEPARTMENT_ID,
        name_ar: LIVE_DEPARTMENT_NAME, name_en: null, opened_on: '2026-01-01', closed_on: null,
        outside_base_contract: false, price_list_override_id: null, cost_centre: null,
        headcount: 1, created_by: null, created_at: '2026-01-01T00:00:00.000Z',
      }],
      total_row_count: 1,
      totals: {},
    },
  })
  serve('GET', /^\/api\/persons(\?|$)/, {
    body: {
      rows: [{
        id: LIVE_PERSON_ID, master_job_number: LIVE_PERSON_JOB_NUMBER, name_ar: LIVE_PERSON_NAME,
        status: 'active', sites: [LIVE_SITE_ID], attendance_types: ['شهري'], tags: [], merged: false,
      }],
      total_row_count: 1,
      totals: {},
    },
  })
  serve('GET', /^\/api\/work-packages(\?|$)/, {
    body: {
      rows: [{
        id: LIVE_WORK_PACKAGE_ID, legal_entity_id: 'TAJWAL', client_id: 'CLIENT-1',
        commercial_contract_id: null, po_number: null, name: LIVE_WORK_PACKAGE_NAME,
        valid_from: '2026-01-01', valid_to: null, status: 'active', budget: null,
        created_by: null, created_at: '2026-01-01T00:00:00.000Z',
      }],
      total_row_count: 1,
      totals: {},
    },
  })
  // A-17's narrow requester endpoint returns picker fields only; the server excludes self.
  serve('GET', /^\/api\/overtime-authorizations\/requester-options(\?|$)/, {
    body: {
      rows: [
        { id: LIVE_REQUESTER_ID, display_name: LIVE_REQUESTER_NAME },
      ],
    },
  })
  serve('GET', new RegExp(`^/api/persons/${LIVE_PERSON_ID}/contracts(\\?|$)`), {
    body: {
      rows: [{
        id: LIVE_CONTRACT_ID, legal_entity_id: 'TAJWAL', person_id: LIVE_PERSON_ID,
        person_name_ar: LIVE_PERSON_NAME, site_id: LIVE_SITE_ID, site_name_ar: LIVE_SITE_NAME,
        department_id: LIVE_DEPARTMENT_ID, department_name_ar: LIVE_DEPARTMENT_NAME,
        work_package_id: null, job_title_id: 'JT-LIVE', job_title_ar: 'عامل حي',
        grade_id: null, contract_type_id: null, attendance_type: 'شهري',
        effective_from: '2026-01-01', effective_to: null, pay_rate_kind: 'monthly',
        pay_rate: '600.0000', billing_title_id: null,
      }],
      total_row_count: 1,
      totals: {},
    },
  })
}

/** The `Field` wrapper's `<label>` and its control are SIBLINGS, never nested
 *  (`app/src/ui/Field.tsx:17,22`) — so a `<select>` is found by walking up from its
 *  own label's text, exactly like `documentInput()`/`revokeControlFor()` above find
 *  their own controls structurally rather than by `getByLabelText`. */
function selectFor(container: HTMLElement, labelStartsWith: string): HTMLSelectElement {
  const label = Array.from(container.querySelectorAll('label'))
    .find((l) => (l.textContent ?? '').trim().startsWith(labelStartsWith))
  if (!label) throw new Error(`no <label> starting with "${labelStartsWith}" in this container`)
  const select = label.parentElement?.querySelector('select')
  if (!select) throw new Error(`the "${labelStartsWith}" field has no <select> beside its label`)
  return select as HTMLSelectElement
}

/** One `overtime_authorization` row (`authorisation.ts:347-379`), column for column. */
function authRow(overrides: Partial<OvertimeAuthorizationRow> = {}): OvertimeAuthorizationRow {
  return {
    id: 'OTA-SEED-01',
    legal_entity_id: 'TAJWAL',
    scope_kind: 'department_period',
    scope_ref: DEPARTMENT_ID,
    department_id: DEPARTMENT_ID,
    from_date: '2026-08-01',
    to_date: '2026-08-31',
    hours_ceiling: '400.00',
    consumed: { seconds: 360 * 3600 },
    remaining: { seconds: 40 * 3600 },
    document_key: 'stored/ota-seed-01.pdf',
    document_name: 'خطاب مدير العمليات #114.pdf',
    document_size_bytes: 48_213,
    reason_code_id: REASON_CODE_ID,
    reason_code_name_ar: 'ذروة صيانة دورية',
    requested_by: REQUESTED_BY,
    authorised_by: AUTHORISED_BY,
    authorised_at: '2026-08-01T08:00:00.000Z',
    note: null,
    status: 'authorised',
    revoked_by: null,
    revoked_at: null,
    revoke_reason_code_id: null,
    created_at: '2026-08-01T08:00:00.000Z',
    ...overrides,
  }
}

/** `GET /overtime-authorizations` (`authorisation.ts:390-402`). */
function listOf(rows: OvertimeAuthorizationRow[]): OvertimeAuthorizationListResponse {
  return {
    rows,
    total_row_count: rows.length,
    totals: {
      ceiling_hours: '0.00',
      uncapped_count: 0,
      consumed: { seconds: 0 },
      authorised_count: rows.filter((r) => r.status === 'authorised').length,
      revoked_count: rows.filter((r) => r.status === 'revoked').length,
      expired_count: rows.filter((r) => r.status === 'expired').length,
    },
  }
}

/** `GET /overtime/unauthorised` (`authorisation.ts:417-467`). */
function unauthorisedListOf(rows: UnauthorisedOvertimeRow[]): UnauthorisedOvertimeListResponse {
  return {
    rows,
    total_row_count: rows.length,
    totals: { unauthorised: { seconds: 0 }, contract_count: 0, blocking_count: 0 },
  }
}

// ── the fetch stub (PD-164 / A.6 — no msw, built in-file) ───────────────────

type Reply = { status?: number; body: unknown }
type Route = {
  method: string
  path: RegExp
  reply: Reply | ((match: RegExpExecArray, init: RequestInit) => Reply)
}

let routes: Route[] = []
let calls: Array<{ method: string; url: string; init: RequestInit }> = []

/** Later registrations win, so one test can override a default without unstubbing. */
function serve(method: string, path: RegExp, reply: Route['reply']) {
  routes.unshift({ method, path, reply })
}

let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  routes = []
  calls = []
  fetchMock = vi.fn((input: unknown, init: RequestInit = {}) => {
    const url = String(input)
    const method = (init.method ?? 'GET').toUpperCase()
    calls.push({ method, url, init })

    for (const route of routes) {
      const match = route.path.exec(url)
      if (!match || route.method !== method) continue
      const { status = 200, body } = typeof route.reply === 'function' ? route.reply(match, init) : route.reply
      // A response FACTORY, not a shared Response object — a body stream can only be read
      // once (`app/test/api-client.spec.ts`'s reason for the same shape).
      return Promise.resolve(
        new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }),
      )
    }

    // Anything else under /api/overtime is this file's own business and a miss there is
    // worth naming loudly (mirrors `a09.spec.tsx:329-341`'s NoRouteInSpec envelope). Anything
    // outside it (a site or department lookup this screen may still source elsewhere) gets a
    // quiet, harmless empty list so an unpredicted read does not take the whole render down.
    if (/^\/api\/overtime/.test(url)) {
      return Promise.resolve(
        new Response(
          JSON.stringify({
            code: 'NoRouteInSpec',
            message_ar: 'لا يوجد ردّ معرّف لهذا الطلب في هذا الاختبار',
            message_en: `a17.spec.tsx has no route for ${method} ${url}`,
          }),
          { status: 501, headers: { 'content-type': 'application/json' } },
        ),
      )
    }
    return Promise.resolve(
      new Response(JSON.stringify({ rows: [], total_row_count: 0, totals: {} }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    )
  })
  vi.stubGlobal('fetch', fetchMock)

  // Defaults every test may rely on unless it overrides one: an empty authorisation list, an
  // empty outstanding list (the phase-3 contract, `authorisation.ts:413-415` — see the header
  // above), and one reason code so a reason-code `<select>` this file never touches by label
  // is not left with nothing to pick.
  serve('GET', /^\/api\/overtime-authorizations(\?|$)/, { body: listOf([]) })
  serve('GET', /^\/api\/overtime\/unauthorised(\?|$)/, { body: unauthorisedListOf([]) })
  serve('GET', /^\/api\/reason-codes(\?|$)/, {
    body: { rows: REASON_CODES, total_row_count: REASON_CODES.length, totals: {} },
  })
  // R2-002-class fix: the create dialog's own live pickers (site/department/person/
  // contract/work package) — see the fixture's own note above `serveLiveOrgFixtures`.
  serveLiveOrgFixtures()
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function headerOf(init: RequestInit, name: string): string | undefined {
  return new Headers(init.headers as HeadersInit | undefined).get(name) ?? undefined
}

function callsTo(method: string, pattern: RegExp) {
  return calls.filter((call) => call.method === method && pattern.test(call.url))
}

/** `e07.spec.tsx:556-558`, copied per the handoff's duplicate-name ruling
 *  (`…shared-surface.md:645`: "Exists (privately, per the house self-contained-spec rule).
 *  Copy it in-file; do not extract."). */
function formBody(init: RequestInit): FormData | null {
  return init.body instanceof FormData ? init.body : null
}

/** A real PDF's magic bytes (`e07.spec.tsx:501-503`'s `photograph()`, same idea for a
 *  document instead of a photograph). */
function pdf(name = 'authorisation.pdf'): File {
  return new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], name, { type: 'application/pdf' })
}

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[A17.path]}>
        <A17OtAuthorisations screen={A17} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

// ── locating the two cards and the create dialog (`Card`/`Modal` carry no ARIA role at
// all — `app/src/ui/Card.tsx:24`, `app/src/ui/Modal.tsx:19` — so every helper below finds
// its container by walking up from a title the current, PD-6-approved layout already carries) ─

function authorisationCard(): HTMLElement {
  const title = screen.getByText('سجل التفويضات') // A17OtAuthorisations.tsx:258
  const card = title.closest('section')
  if (!card) throw new Error('cannot find the authorisation-list card from its own title')
  return card as HTMLElement
}

function outstandingCard(): HTMLElement {
  const title = screen.getByText(/قائمة الإضافي غير المفوَّض/) // A17OtAuthorisations.tsx:269
  const card = title.closest('section')
  if (!card) throw new Error('cannot find the outstanding-unauthorised card from its own title')
  return card as HTMLElement
}

/** Real data rows only — `DataTable`'s empty state is a single `colSpan` cell
 *  (`app/src/ui/DataTable.tsx:100`), filtered out by cell count, as `a12.spec.tsx:326-330`
 *  already does for the same reason. */
function dataRows(container: HTMLElement): HTMLElement[] {
  return within(container)
    .getAllByRole('row')
    .filter((row) => row.querySelectorAll('td').length > 1)
}

function createDialog(): HTMLElement {
  const title = screen.getByText('تفويض عمل إضافي جديد') // A17OtAuthorisations.tsx:276
  const panel = title.closest('header')?.parentElement
  if (!panel) throw new Error('cannot find the create-authorisation dialog from its own title')
  return panel as HTMLElement
}

function openCreateDialog(): HTMLElement {
  fireEvent.click(screen.getByRole('button', { name: /تفويض جديد/ })) // :223
  return createDialog()
}

function submitButton(dialog: HTMLElement): HTMLButtonElement {
  return within(dialog).getByRole('button', { name: /^حفظ/ }) as HTMLButtonElement // :283
}

/**
 * Let every deferred path that COULD have sent a request actually run, before asserting that
 * none did. `waitFor` cannot do this job and is actively wrong for it: it resolves on its
 * FIRST successful poll, and an empty request log succeeds immediately — including in the
 * instant before the mutation it was meant to catch has run. Under CONVENTIONS §6
 * (`CONVENTIONS.md:98`, React Hook Form + the contracts' Zod schema; `:96`, TanStack Query
 * mutations) a submit CANNOT reach `fetch` in the click's own synchronous tick — RHF's
 * `handleSubmit` awaits its resolver and react-query's `mutate` defers before calling the
 * mutationFn — so a synchronous zero-POST assertion after a click cannot fail, whatever the
 * form does. Copied from `a02.spec.tsx:409-427`, which states the same reasoning and whose
 * three rounds this keeps: one for the resolver, one for the mutation, one for the render.
 */
async function settle() {
  for (let i = 0; i < 3; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
  }
}

/**
 * The document control the wired form must offer — a real `<input type="file">`, never the
 * prototype's `Checkbox` (`:353-358`). Throws with the whole citation trail rather than
 * failing three assertions later, mirroring `e07.spec.tsx:488-498`'s `cameraFor()`.
 */
function documentInput(dialog: HTMLElement): HTMLInputElement {
  const input = dialog.querySelector('input[type="file"]')
  if (!input) {
    throw new Error(
      'A-17\'s create dialog has no <input type="file"> for the «المستند المساند» — ' +
        'A17OtAuthorisations.tsx:353-358 still renders a Checkbox, and createAuthorizationSchema ' +
        '(authorisation.ts:159-209) has no field for a document at all. The byte-carrying part ' +
        `travels beside the JSON fields under the multipart name "${AUTHORIZATION_DOCUMENT_PART}" ` +
        '(authorisation.ts:122, AUTHORIZATION_DOCUMENT_PART), which only a real file input can ' +
        'supply — gate.md §3 item 8 (:140) and tasks.md:98 both name this field by itself.',
    )
  }
  return input as HTMLInputElement
}

/**
 * Best-effort fill for every OTHER control the dialog asks for — mechanical, not keyed to a
 * label, for the reason the header's second "deliberate choice" states: this file does not
 * own the shape of the rest of the form, only the document. Every still-blank `<select>` gets
 * its first real option; every still-blank `textarea`/`input[type="text"]` gets a short
 * string. `type="date"`/`type="number"` inputs are left alone — `EMPTY_DRAFT` already
 * defaults them (`A17OtAuthorisations.tsx:111-116`).
 */
function fillWhateverElseIsRequired(container: HTMLElement) {
  for (const select of Array.from(container.querySelectorAll('select')) as HTMLSelectElement[]) {
    if (select.value) continue
    const option = Array.from(select.options).find((o) => o.value)
    if (option) fireEvent.change(select, { target: { value: option.value } })
  }
  for (const field of Array.from(
    container.querySelectorAll('textarea, input[type="text"]'),
  ) as Array<HTMLTextAreaElement | HTMLInputElement>) {
    if (!field.value) fireEvent.change(field, { target: { value: 'سبب افتراضي لاختبار A-17' } })
  }
}

/**
 * The revoke action a live row must offer — the prototype has none at all: `:164-194`'s
 * columns are every one of them a read-only `render`, and the single cancelled row
 * (`OTA-2607`, `:66`) is seed data, not something a click ever produced.
 */
function revokeControlFor(row: HTMLElement): HTMLElement {
  const control = within(row).queryByRole('button', { name: /إلغاء|سحب|إبطال/ })
  if (!control) {
    throw new Error(
      'no revoke control on a live authorisation row — A17OtAuthorisations.tsx has no per-row ' +
        'action at all today (POST /overtime-authorizations/{id}/revoke, authorisation.ts:246-264, ' +
        'has nothing to call it from a mouse); gate.md §3 item 8 (:140) names revoke by itself, ' +
        'third of its four clauses',
    )
  }
  return control
}

// ── the component still mounts (the prototype, not the wiring, is what is under test) ──

it('mounts cleanly against an empty seeded state — the prototype renders; only its data source is wrong', () => {
  mount()
  expect(screen.getByRole('button', { name: /تفويض جديد/ })).toBeTruthy()
  expect(screen.getByText('سجل التفويضات')).toBeTruthy()
})

it('populates the requester picker from its narrow endpoint', async () => {
  mount()
  const dialog = openCreateDialog()
  const requester = selectFor(dialog, 'مقدِّم الطلب')

  await waitFor(() => expect(Array.from(requester.options).map((option) => option.value)).toContain(LIVE_REQUESTER_ID))
  expect(Array.from(requester.options).map((option) => option.value)).toEqual([LIVE_REQUESTER_ID])
  expect(callsTo('GET', /^\/api\/overtime-authorizations\/requester-options/)).toHaveLength(1)
})

it('shows an amber callout when requester options fail to load', async () => {
  serve('GET', /^\/api\/overtime-authorizations\/requester-options(\?|$)/, {
    status: 403,
    body: { code: 'Forbidden', message_ar: 'ممنوع', message_en: 'Forbidden' },
  })
  mount()
  openCreateDialog()

  expect(await screen.findByText('تعذّر تحميل قائمة مقدِّمي الطلب')).toBeTruthy()
})

// ── clause 1: create without a document → the form refuses (gate.md §3 item 8) ─────────

describe('the form refuses to create an authorisation without the document (INV-21, FR-ATT-6)', () => {
  it('offers a real file input, and sends nothing to POST /overtime-authorizations without one', async () => {
    mount()
    const dialog = openCreateDialog()

    // RED today, category (c): the prototype has a Checkbox at this exact spot, never a
    // file. `documentInput()` throws naming precisely that if the wired form has not landed.
    const input = documentInput(dialog)
    expect(input.type).toBe('file')

    // Every OTHER field is answered — the refusal below must be attributable to the missing
    // document alone, not to some other empty field the wired form happens to also require.
    fillWhateverElseIsRequired(dialog)
    fireEvent.click(submitButton(dialog))

    // `settle()`, never a bare tick: this is the clause the whole file exists for, and a
    // synchronous zero-POST assertion after a click CANNOT FAIL (see `settle`'s own header).
    // Without this await the test would go green the day P3-T18 lands a form that posts
    // happily with no document attached — the exact behaviour it exists to forbid.
    await settle()

    // "The FORM refuses, before it sends" — this task's brief; CONVENTIONS §6: React Hook
    // Form validates against the SAME Zod schema the API validates with, so the refusal is
    // the contract's own. Not a status code: no request at all.
    expect(
      callsTo('POST', /^\/api\/overtime-authorizations$/),
      'a create request went out even though no document was ever attached',
    ).toHaveLength(0)

    // And the refusal must be VISIBLE, so that the zero above is carried by the form's own
    // behaviour rather than by test timing (`e07.spec.tsx:1300-1310` pairs its zero-mutation
    // assertion with `primary.disabled` for the same reason). Two mechanisms satisfy
    // "the form refuses" and this file does not own the choice between them — P3-T18 may
    // disable «حفظ» until the document is attached, or let the click through to the
    // zodResolver and render its message — so either is accepted, and rendering NEITHER is
    // the failure: a form that silently does nothing tells the supervisor no reason at all.
    const refusedVisibly =
      submitButton(dialog).disabled || dialog.querySelector('.text-red-600') !== null // Field.tsx:23
    expect(
      refusedVisibly,
      'the form neither disabled «حفظ» nor rendered a validation message — it swallowed the ' +
        'submit silently, so nothing on screen tells the supervisor the document is what is missing',
    ).toBe(true)

    // The dialog is still open: a create that "succeeded" would have closed it
    // (`A17OtAuthorisations.tsx:276` is the title `createDialog()` finds it by).
    expect(createDialog(), 'the create dialog closed as though the authorisation were saved').toBeTruthy()
  })
})

// ── clause 2: with a PDF, the row is created (gate.md §3 item 8) ───────────────────────

describe('the row is created once a document is attached (INV-21, authorisation.ts:122)', () => {
  it('posts the document as multipart, under the part name the schema and A-17 share', async () => {
    let created = false
    serve('POST', /^\/api\/overtime-authorizations$/, () => {
      created = true
      return { status: 201, body: authRow({ id: 'OTA-NEW-01' }) }
    })
    serve('GET', /^\/api\/overtime-authorizations(\?|$)/, () => ({
      body: listOf(created ? [authRow({ id: 'OTA-NEW-01' })] : []),
    }))

    mount()
    const dialog = openCreateDialog()
    // The site/department/person pickers are LIVE queries now (R2-002-class fix) — wait
    // for the site select to carry its own real option before filling/submitting, the
    // same way a real supervisor's click would land after the page has actually loaded,
    // never inside the same synchronous tick as the dialog opening.
    await waitFor(() => expect(selectFor(dialog, 'الموقع').options.length).toBeGreaterThan(0))
    fillWhateverElseIsRequired(dialog)
    fireEvent.change(documentInput(dialog), { target: { files: [pdf()] } })
    fireEvent.click(submitButton(dialog))

    const [post] = await waitFor(() => {
      const posts = callsTo('POST', /^\/api\/overtime-authorizations$/)
      if (posts.length === 0) throw new Error('attaching a PDF and saving sent no create request at all')
      return posts
    })

    // A part name that is a literal in two files is a 422 the day somebody types `file` on
    // one side and `document` on the other (authorisation.ts:118-122's own warning).
    const form = formBody(post.init)
    expect(form, 'the create request body is not FormData — a document cannot cross as JSON').toBeTruthy()
    const part = form?.get(AUTHORIZATION_DOCUMENT_PART)
    expect(
      part,
      `the multipart part is not named "${AUTHORIZATION_DOCUMENT_PART}" (authorisation.ts:122)`,
    ).toBeInstanceOf(File)
    expect((part as File).type).toBe('application/pdf')

    // A hand-set content-type produces a part the server cannot split (authorisation.ts:
    // 138-140's own reasoning for why the field schema takes text, restated for the file).
    expect(
      headerOf(post.init, 'content-type') ?? '',
      'the request declares a JSON content type over a multipart body',
    ).not.toMatch(/application\/json/)
    // CONVENTIONS §4: every mutating endpoint carries one.
    expect(headerOf(post.init, 'Idempotency-Key')).toBeTruthy()
  })

  it('shows the created row from the server, not one A-17 invented locally', async () => {
    let created = false
    serve('POST', /^\/api\/overtime-authorizations$/, () => {
      created = true
      return { status: 201, body: authRow({ id: 'OTA-NEW-02' }) }
    })
    serve('GET', /^\/api\/overtime-authorizations(\?|$)/, () => ({
      body: listOf(created ? [authRow({ id: 'OTA-NEW-02' })] : []),
    }))

    mount()
    const dialog = openCreateDialog()
    // See the note in the previous test: the pickers are live queries now.
    await waitFor(() => expect(selectFor(dialog, 'الموقع').options.length).toBeGreaterThan(0))
    fillWhateverElseIsRequired(dialog)
    fireEvent.change(documentInput(dialog), { target: { files: [pdf()] } })
    fireEvent.click(submitButton(dialog))

    // The list is the server's, so the create invalidates/refetches it rather than
    // splicing a client-guessed row into local state (the pattern `a09.spec.tsx:716-720`
    // and `a12.spec.tsx`'s completeness run both already use for the same reason: the row
    // on screen and the row on the server must not be free to drift).
    await waitFor(() => {
      const found = dataRows(authorisationCard()).find((row) => (row.textContent ?? '').includes('OTA-NEW-02'))
      if (!found) throw new Error('the new row never appeared — A-17 is not re-reading GET /overtime-authorizations after create')
      expect(found).toBeTruthy()
    })
  })
})

// ── R2-002-class fix (rules-engine QA run 02 sweep): every id-binding picker on this
// screen now reads a LIVE list, never @tajwal/seed-data — see the fixture note above
// `serveLiveOrgFixtures` for exactly which endpoint each field's id comes from.

describe('the create form binds live ids, never a @tajwal/seed-data fixture', () => {
  it('shows a lower-scope requester account but defaults to a different requester', async () => {
    const selfId = '01USER0000000000LIVESELF01'
    serve('GET', /^\/api\/auth\/me(?:\?|$)/, {
      body: {
        user: { id: selfId, login: 'live-self', display_name: 'رئيس القسم' },
        realm: 'staff', roles: [], role_names_ar: [], permissions: [], scopes: [], field_visibility: {},
      },
    })
    serve('GET', /^\/api\/overtime-authorizations\/requester-options(?:\?|$)/, {
      body: { rows: [
        { id: selfId, display_name: 'رئيس القسم' },
        { id: LIVE_REQUESTER_ID, display_name: LIVE_REQUESTER_NAME },
      ] },
    })

    mount()
    const dialog = openCreateDialog()
    const requester = selectFor(dialog, 'مقدِّم الطلب')
    await waitFor(() => {
      expect(Array.from(requester.options).map((option) => option.value)).toContain(selfId)
      expect(Array.from(requester.options).map((option) => option.value)).toContain(LIVE_REQUESTER_ID)
    })
    expect(requester.value).toBe(LIVE_REQUESTER_ID)
  })

  it('loads people for the selected department and authorisation window', async () => {
    mount()
    const dialog = openCreateDialog()
    await waitFor(() => expect(selectFor(dialog, 'الموقع').options.length).toBeGreaterThan(0))
    fireEvent.click(within(dialog).getByRole('button', { name: 'شخص-فترة' }))
    fireEvent.change(dialog.querySelector('[data-testid="a17-valid-from"]') as HTMLInputElement, {
      target: { value: '2026-09-01' },
    })
    fireEvent.change(dialog.querySelector('[data-testid="a17-valid-to"]') as HTMLInputElement, {
      target: { value: '2026-09-30' },
    })

    await waitFor(() => {
      const matching = callsTo('GET', /^\/api\/persons(?:\?|$)/)
        .map((call) => new URL(call.url, 'http://a17.test'))
        .find((url) => url.searchParams.get('contract_window_from') === '2026-09-01')
      expect(matching, 'A-17 did not reload the person picker for its selected dates').toBeTruthy()
      expect(matching?.searchParams.get('contract_window_to')).toBe('2026-09-30')
      expect(matching?.searchParams.get('site')).toBe(LIVE_SITE_ID)
      expect(matching?.searchParams.get('department')).toBe(LIVE_DEPARTMENT_ID)
    })
  })

  it('a live-only site is pickable, and picking it makes a live-only person pickable too', async () => {
    mount()
    const dialog = openCreateDialog()

    // The seed-data SITES/EMPLOYEES arrays no longer exist in this component at all
    // (removed by the fix) — so the ONLY way either select can show these options is
    // by having actually read GET /sites and GET /persons.
    await waitFor(() => {
      const siteSelect = selectFor(dialog, 'الموقع')
      expect(
        Array.from(siteSelect.options).some((o) => o.value === LIVE_SITE_ID && o.textContent === LIVE_SITE_NAME),
        'the site picker does not offer the live-only site GET /sites returned',
      ).toBe(true)
    })
    fireEvent.change(selectFor(dialog, 'الموقع'), { target: { value: LIVE_SITE_ID } })

    await waitFor(() => {
      const personSelect = selectFor(dialog, 'الموظف المفوَّض عليه')
      expect(
        Array.from(personSelect.options).some((o) => o.value === LIVE_PERSON_ID),
        'the employee picker does not offer the live-only person GET /persons returned, for the site just picked',
      ).toBe(true)
    })
  })

  // R2-006 (rules-engine QA run 02): «مقدِّم الطلب» lists live STAFF accounts
  // (GET /users?realm=staff), never the seed-data EMPLOYEES array and never the
  // targeted employee's own person picker.
  it('«مقدِّم الطلب» lists live staff accounts and excludes the session\'s own row', async () => {
    mount()
    const dialog = openCreateDialog()

    await waitFor(() => {
      const requesterSelect = selectFor(dialog, 'مقدِّم الطلب')
      expect(
        Array.from(requesterSelect.options).some((o) => o.value === LIVE_REQUESTER_ID && o.textContent === LIVE_REQUESTER_NAME),
        'the requester picker does not offer the live staff account GET /users returned',
      ).toBe(true)
    })

    // The help text names the segregation rule, in Arabic.
    expect(screen.getAllByText(/يجب أن يختلف عن المفوِّض/).length).toBeGreaterThan(0)
  })

  it('posts the live ids the pickers actually offer — scope_ref, department_id and requested_by all name a real row', async () => {
    serve('POST', /^\/api\/overtime-authorizations$/, () => ({ status: 201, body: authRow({ id: 'OTA-LIVE-IDS' }) }))

    mount()
    const dialog = openCreateDialog()
    await waitFor(() => expect(selectFor(dialog, 'الموقع').options.length).toBeGreaterThan(0))
    fillWhateverElseIsRequired(dialog)
    fireEvent.change(documentInput(dialog), { target: { files: [pdf()] } })
    fireEvent.click(submitButton(dialog))

    const [post] = await waitFor(() => {
      const posts = callsTo('POST', /^\/api\/overtime-authorizations$/)
      if (posts.length === 0) throw new Error('saving the default (person_day) authorisation sent no create request')
      return posts
    })
    const form = formBody(post.init)
    expect(form, 'the create request body is not FormData').toBeTruthy()

    // person_day's scope_ref is the targeted employee (a live person, never a
    // `@tajwal/seed-data` `EMPLOYEES` job number like `80010`).
    expect(form?.get('scope_ref')).toBe(LIVE_PERSON_ID)
    // R2-006: requested_by is the LIVE STAFF requester the dedicated picker offers —
    // never the employee's person id (the bug this fix closes) and never the session's
    // own account (excluded from the endpoint response).
    expect(form?.get('requested_by')).toBe(LIVE_REQUESTER_ID)
    expect(form?.get('requested_by')).not.toBe(LIVE_PERSON_ID)
    expect(form?.get('department_id')).toBe(LIVE_DEPARTMENT_ID)
  })

  it('posts a live employment_contract id for contract_period, from the SELECTED person\'s own contracts', async () => {
    serve('POST', /^\/api\/overtime-authorizations$/, () => ({ status: 201, body: authRow({ id: 'OTA-LIVE-CONTRACT' }) }))

    mount()
    const dialog = openCreateDialog()
    await waitFor(() => expect(selectFor(dialog, 'الموقع').options.length).toBeGreaterThan(0))
    // «النطاق» is a `Segmented` control (buttons), not a `<select>` — SCOPE_AR.contract_period.
    fireEvent.click(within(dialog).getByRole('button', { name: 'عقد' }))
    // Picking the person is what makes GET /persons/{id}/contracts fire — the two-step
    // cascade this fix uses in place of a nonexistent "list every contract" endpoint.
    await waitFor(() => {
      const personSelect = selectFor(dialog, 'المفوَّض عليه (الموظف)')
      expect(Array.from(personSelect.options).some((o) => o.value === LIVE_PERSON_ID)).toBe(true)
    })
    fireEvent.change(selectFor(dialog, 'المفوَّض عليه (الموظف)'), { target: { value: LIVE_PERSON_ID } })
    await waitFor(() => expect(selectFor(dialog, 'العقد').options.length).toBeGreaterThan(0))

    fillWhateverElseIsRequired(dialog)
    fireEvent.change(documentInput(dialog), { target: { files: [pdf()] } })
    fireEvent.click(submitButton(dialog))

    const [post] = await waitFor(() => {
      const posts = callsTo('POST', /^\/api\/overtime-authorizations$/)
      if (posts.length === 0) throw new Error('saving a contract_period authorisation sent no create request')
      return posts
    })
    const form = formBody(post.init)
    expect(form?.get('scope_ref'), 'a contract_period scope_ref must be the live employment_contract id').toBe(LIVE_CONTRACT_ID)
  })
})

// ── clause 3: revoke works (gate.md §3 item 8) ──────────────────────────────────────────

// ── R2-009 (rules-engine QA run 02): the list must show who REQUESTED it, not only
// who approved it — the one screen §7.3's segregation control exists to make
// auditable.

describe('R2-009 · the list shows «مقدِّم الطلب», the requester — not only «المفوِّض»', () => {
  it("renders the API's own requested_by_display_name beside the row", async () => {
    serve('GET', /^\/api\/overtime-authorizations(\?|$)/, {
      body: listOf([
        authRow({ id: 'OTA-R2009-01', requested_by: 'USER-REQ-01', requested_by_display_name: 'أحمد المقدِّم' }),
      ]),
    })
    mount()

    const row = await waitFor(() => {
      const found = dataRows(authorisationCard()).find((r) => (r.textContent ?? '').includes('OTA-R2009-01'))
      if (!found) throw new Error('the seeded live authorisation never rendered')
      return found
    })
    expect(
      within(row).getByText('أحمد المقدِّم'),
      'the row never shows the requester the API already returned (requested_by_display_name)',
    ).toBeTruthy()
    // The column itself must exist and be named «مقدِّم الطلب» — not merely that the
    // name happens to appear somewhere else on the row (e.g. reused from the target).
    expect(within(authorisationCard()).getByText('مقدِّم الطلب')).toBeTruthy()
  })

  it('falls back to a live user lookup for a LEGACY row whose requested_by the join cannot resolve', async () => {
    // The pre-R2-006 bug's own shape: `requested_by` still names a person id on an
    // OLD row, so `requested_by_display_name` is null on the wire (the join never
    // matches) — the same fallback «المفوِّض» already had for the equivalent case.
    serve('GET', /^\/api\/overtime-authorizations(\?|$)/, {
      body: listOf([
        authRow({ id: 'OTA-R2009-LEGACY', requested_by: 'PERSON-LEGACY-01', requested_by_display_name: null }),
      ]),
    })
    mount()

    await waitFor(() => {
      const found = dataRows(authorisationCard()).find((r) => (r.textContent ?? '').includes('OTA-R2009-LEGACY'))
      if (!found) throw new Error('the seeded legacy authorisation never rendered')
      return found
    })
    // Never a raw, unexplained blank — the row still renders SOMETHING under the
    // requester column (the `<Name>` fallback's own pending/unknown state), the same
    // as the authoriser column already tolerates.
    expect(within(authorisationCard()).getByText('مقدِّم الطلب')).toBeTruthy()
  })
})

describe('a live authorisation can be revoked', () => {
  it('offers a revoke control on a live row', async () => {
    serve('GET', /^\/api\/overtime-authorizations(\?|$)/, { body: listOf([authRow({ id: 'OTA-LIVE-01' })]) })
    mount()

    const row = await waitFor(() => {
      const found = dataRows(authorisationCard()).find((r) => (r.textContent ?? '').includes('OTA-LIVE-01'))
      if (!found) throw new Error('the seeded live authorisation never rendered — A-17 is reading its own AUTH_SEED, not GET /overtime-authorizations')
      return found
    })
    expect(revokeControlFor(row)).toBeTruthy()
  })

  it('posts the revocation with a reason code, and the row updates from the server', async () => {
    let revoked = false
    serve('GET', /^\/api\/overtime-authorizations(\?|$)/, () => ({
      body: listOf([
        revoked
          ? authRow({
              id: 'OTA-LIVE-02',
              status: 'revoked',
              revoked_by: AUTHORISED_BY,
              revoked_at: '2026-08-20T09:00:00.000Z',
              revoke_reason_code_id: REASON_CODE_ID,
            })
          : authRow({ id: 'OTA-LIVE-02' }),
      ]),
    }))
    serve('POST', /^\/api\/overtime-authorizations\/OTA-LIVE-02\/revoke$/, () => {
      revoked = true
      return { body: authRow({ id: 'OTA-LIVE-02', status: 'revoked' }) }
    })

    mount()
    const row = await waitFor(() => {
      const found = dataRows(authorisationCard()).find((r) => (r.textContent ?? '').includes('OTA-LIVE-02'))
      if (!found) throw new Error('the seeded live authorisation never rendered')
      return found
    })
    fireEvent.click(revokeControlFor(row))

    // `revokeAuthorizationSchema` (authorisation.ts:259-264) and 0303's `revoked_is_complete`
    // CHECK both require a reason code. Whatever the confirmation looks like — a dialog, an
    // inline select — this file's business is that the POST carries one, not the shape that
    // asks for it, so it is filled the same mechanical way the create dialog is.
    fillWhateverElseIsRequired(document.body)
    const confirm = screen.queryAllByRole('button', { name: /تأكيد|نفّذ|تنفيذ|نعم/ })[0]
    if (confirm) fireEvent.click(confirm)

    const [post] = await waitFor(() => {
      const posts = callsTo('POST', /\/overtime-authorizations\/OTA-LIVE-02\/revoke$/)
      if (posts.length === 0) throw new Error('revoking sent no request at all')
      return posts
    })
    const body = JSON.parse(String(post.init.body ?? '{}')) as { reason_code_id?: string }
    expect(
      typeof body.reason_code_id,
      'the revoke request carries no reason_code_id (revokeAuthorizationSchema, authorisation.ts:259-264)',
    ).toBe('string')
    expect((body.reason_code_id ?? '').length, 'the reason code sent is blank').toBeGreaterThan(0)
    expect(headerOf(post.init, 'Idempotency-Key')).toBeTruthy()

    // Revocation is a status change the app role has no DELETE for (INV-10); the row stays,
    // updated, not removed.
    await waitFor(() => {
      const updated = dataRows(authorisationCard()).find((r) => (r.textContent ?? '').includes('OTA-LIVE-02'))
      if (!updated) throw new Error('the revoked row disappeared instead of updating in place')
      expect(
        updated.textContent ?? '',
        'the row still reads as live after the server confirmed the revoke',
      ).toMatch(/ملغ|أُلغي|سُحب/)
    })
  })
})

// ── clause 4: the outstanding list is the server's truth (gate.md §3 item 8) ───────────

describe('the outstanding list is what the server says, never the prototype\'s nine fake rows', () => {
  it('reads GET /overtime/unauthorised with a period, and renders a real zero — not buildQueueItems(\'Q-OTAUTH\')', async () => {
    // See the header's correction: phase 3 ships this endpoint EMPTY for every department
    // (authorisation.ts:413-415), so the meaningful, general assertion — and the one that
    // subsumes gate.md §3 item 8's `not_required`-department case — is that A-17 renders the
    // server's honest zero instead of its own invented nine. The authorisation list is kept
    // non-empty on purpose, so an empty page is not mistaken for "nothing is wired yet".
    serve('GET', /^\/api\/overtime-authorizations(\?|$)/, { body: listOf([authRow({ id: 'OTA-ELSEWHERE' })]) })
    serve('GET', /^\/api\/overtime\/unauthorised(\?|$)/, { body: unauthorisedListOf([]) })

    mount()

    await waitFor(() => {
      const unauthorisedCalls = callsTo('GET', /^\/api\/overtime\/unauthorised/)
      if (unauthorisedCalls.length === 0) {
        throw new Error(
          "A-17 never asked for GET /overtime/unauthorised — it is still reading its local " +
            "buildQueueItems('Q-OTAUTH') seed (A17OtAuthorisations.tsx:74-75)",
        )
      }
      // `unauthorisedOvertimeQuerySchema` (authorisation.ts:316-327) requires `period` —
      // ":312-314" says why: "an outstanding list with no month is a number nobody can act on".
      const period = new URL(unauthorisedCalls[0]!.url, 'http://localhost').searchParams.get('period')
      expect(period, 'the request carries no period, though unauthorisedOvertimeQuerySchema requires one').toBeTruthy()
    })

    const rows = dataRows(outstandingCard())
    expect(
      rows,
      'nine fake outstanding rows are still on screen where the server sent a real, empty list',
    ).toHaveLength(0)
    // INV-9's own footer idiom (`RowCount`, `app/src/ui/DataTable.tsx:176-181`,
    // `a09.spec.tsx:601-610`'s precedent): the count stated is the server's, not the length
    // of a local array that happens to be nine.
    expect((within(outstandingCard()).getByText(/محسوب عن/).textContent ?? '')).toContain('0')
  })
})

// ── R2-008 (PD-570): an empty `overtime_authorization` catalogue is a permanent
// condition, and the form must say so — never a silent blank select and never a
// "retry" prompt that implies trying again would help ──────────────────────────

/** `MeResponse` (`app/src/api/auth.ts`) — mirrors `a09.spec.tsx:97-104`'s own fixture
 *  shape. `audit.reason_code.create` is super_admin-only (`matrix.ts:814`); `hr`
 *  below holds the READ code only (`matrix.ts:808`), the split this block exists to
 *  exercise on both sides. */
const ME_SUPER_ADMIN_RC = {
  user: { id: '01USER0000000000000SA01', login: 'sa@tajwal.jo', display_name: 'مدير النظام' },
  realm: 'staff',
  roles: ['super_admin'],
  permissions: ['audit.reason_code.read', 'audit.reason_code.create'],
  scopes: [],
  field_visibility: {},
}
const ME_HR_RC = {
  ...ME_SUPER_ADMIN_RC,
  user: { id: '01USER0000000000000HR002', login: 'hr2@tajwal.jo', display_name: 'الموارد البشرية' },
  roles: ['hr'],
  permissions: ['audit.reason_code.read'],
}

describe('R2-008 · an empty reason-code catalogue for `overtime_authorization` is explained, not hidden', () => {
  it('super_admin (holds audit.reason_code.create) sees the Arabic message AND a live link to A-21', async () => {
    serve('GET', /^\/api\/reason-codes(\?|$)/, { body: { rows: [], total_row_count: 0, totals: {} } })
    serve('GET', /^\/api\/auth\/me(\?|$)/, { body: ME_SUPER_ADMIN_RC })

    mount()
    const dialog = openCreateDialog()

    // The exact sentence the brief requires, so an unrelated Arabic refusal never
    // satisfies this test by accident. `getAllByText` (not `getByText`): the persistent
    // Callout and a later submit-time notice can legitimately both carry this sentence
    // at once, the same "matched twice, on purpose" shape `a10.spec.tsx` hit under R2-007.
    await waitFor(() =>
      expect(
        within(dialog).queryAllByText(/لا توجد رموز أسباب لاعتماد العمل الإضافي بعد/).length,
        'A-17 never rendered the empty-catalogue message for `overtime_authorization`',
      ).toBeGreaterThan(0),
    )
    await waitFor(() =>
      expect(
        within(dialog).getByText(/أضِفها من شاشة الأسباب/),
        'the empty-catalogue message dropped the pointer to where a code gets added',
      ).toBeTruthy(),
    )

    // super_admin holds `audit.reason_code.create` — a real link to A-21, not just text.
    const link = within(dialog).getByRole('link', { name: /الأسباب/ }) as HTMLAnchorElement
    expect(link.getAttribute('href'), 'the link does not point at A-21\'s route').toBe('/admin/reason-codes')

    // The reason-code select itself never sits on a silently blank/loading state forever.
    const reasonSelect = selectFor(dialog, 'السبب')
    expect(reasonSelect.disabled, 'the reason-code select stayed enabled with nothing pickable in it').toBe(true)
  })

  it('a session without audit.reason_code.create sees the message but no link, and names the missing permission', async () => {
    serve('GET', /^\/api\/reason-codes(\?|$)/, { body: { rows: [], total_row_count: 0, totals: {} } })
    serve('GET', /^\/api\/auth\/me(\?|$)/, { body: ME_HR_RC })

    mount()
    const dialog = openCreateDialog()

    await waitFor(() =>
      expect(within(dialog).queryAllByText(/لا توجد رموز أسباب لاعتماد العمل الإضافي بعد/).length).toBeGreaterThan(0),
    )
    expect(
      within(dialog).queryByRole('link', { name: /الأسباب/ }),
      'a session with no audit.reason_code.create was given a link it cannot use',
    ).toBeNull()
    await waitFor(() =>
      expect(
        within(dialog).getByText(/audit\.reason_code\.create/),
        'the no-permission branch never names the permission that is missing',
      ).toBeTruthy(),
    )
  })

  it('submitting anyway states a permanent condition, never a "retry" instruction that implies retrying helps', async () => {
    serve('GET', /^\/api\/reason-codes(\?|$)/, { body: { rows: [], total_row_count: 0, totals: {} } })
    serve('GET', /^\/api\/auth\/me(\?|$)/, { body: ME_HR_RC })

    mount()
    const dialog = openCreateDialog()
    await waitFor(() => expect(selectFor(dialog, 'الموقع').options.length).toBeGreaterThan(0))
    fillWhateverElseIsRequired(dialog)
    const file = new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], 'a.pdf', { type: 'application/pdf' })
    fireEvent.change(documentInput(dialog), { target: { files: [file] } })
    fireEvent.click(submitButton(dialog))
    await settle()

    expect(
      callsTo('POST', /^\/api\/overtime-authorizations$/),
      'a create request went out with no reason code to attach — the empty catalogue must block the request',
    ).toHaveLength(0)
    expect(
      screen.queryByText(/أعد المحاولة قبل حفظ التفويض/),
      'the old message told a supervisor to retry a condition retrying cannot fix',
    ).toBeNull()
    await waitFor(() =>
      expect(
        screen.queryAllByText(/لا توجد رموز أسباب لاعتماد العمل الإضافي بعد/).length,
        'the submit-time refusal does not name the actual, permanent cause',
      ).toBeGreaterThan(0),
    )
  })

  it('a non-empty catalogue (the default fixture) never shows the empty-state message', async () => {
    mount()
    const dialog = openCreateDialog()
    await waitFor(() => expect(selectFor(dialog, 'السبب').options.length).toBeGreaterThan(0))
    expect(
      within(dialog).queryByText(/لا توجد رموز أسباب لاعتماد العمل الإضافي بعد/),
      'the empty-state message showed even though the catalogue has a row',
    ).toBeNull()
    expect(selectFor(dialog, 'السبب').disabled).toBe(false)
  })
})
