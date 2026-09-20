import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DelegationListTotals, DelegationRow, ExternalRepRow, ExternalUserListTotals } from '@tajwal/contracts'
import A18ExternalUsers from '../../src/pages/admin/A18ExternalUsers'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'

/**
 * A-18 «المستخدمون الخارجيون والتفويضات» — the reps tab — against the real API
 * (spec §5, `useExternalUsers()`).
 *
 * Automates gate.md §3 check 11 as far as a browser can reach it — *"invite a rep for
 * CL-03 → invited; accept through the token link → active with a due date 90 days out;
 * re-verify → advanced; set the CL-03 contract `valid_to` to yesterday → the rep is
 * suspended with an audit event"*. The token link and the audit row are server-side and
 * belong to `api/test/gates/p1/external-lifecycle.spec.ts`; what is proved HERE is that
 * the screen reads each of those states from the API instead of deciding them, and that
 * nothing on it moves the clock the server owns.
 *
 * ## Why this screen is the one that has to be honest about a date
 *
 * A client representative is an employee of the CLIENT, not of Tajwal (§5.8), so no HR
 * event in this system will ever deactivate him. An ex-employee of the client keeps
 * approving attendance sheets indefinitely and neither side notices: on Tajwal's side
 * nothing happened, and on the client's side the account is invisible. The account
 * therefore carries a re-verification date, a sponsor advances it, and **silence
 * deactivates** — `reverify_due_at` passing SUSPENDS the account rather than extending
 * it (`packages/contracts/src/users.ts`, the note above `externalRepRowSchema`).
 *
 * Which is why `days_to_due` is computed SERVER-side, in Asia/Amman, and shipped on the
 * row: the lapse job counts in Amman, and a countdown the browser recomputes in its own
 * timezone is a KPI that disagrees with the job acting on it — a KPI nobody trusts
 * twice. Every countdown assertion below reads the server's integer.
 *
 * ## The screen is approved UI (PD-6): wired in place, never rewritten
 *
 * Today `A18ExternalUsers.tsx` reads the module-level `INITIAL_REPS`,
 * `INITIAL_DELEGATIONS`, `TODAY` and `INTERNAL_USERS` constants and computes every KPI,
 * every countdown and every status from them. So every assertion below fails — that is
 * the point. It must fail as an assertion about data the screen did not ask the server
 * for, never as a crash inside this file.
 *
 * Written red ahead of P1-T14; made green by P1-T14 (`app/src/api/users.ts` +
 * `A18ExternalUsers.tsx`).
 *
 * ## Three deliberate choices, stated once
 *
 *   `fetch` is stubbed with `vi.stubGlobal`, not msw. tasks.md suggests msw; msw is not
 *   installed, and `app/test/api-client.spec.ts`, `auth-boundary.spec.tsx` and the five
 *   p0 page specs already share a working fetch-stub pattern. One convention beats two.
 *
 *   Every mocked payload is the shape the server really sends, copied from the landed
 *   code rather than invented: `GET /users/external` from `UsersAdminController.listExternal`
 *   (a `{rows, total_row_count, totals}` envelope of `externalRepRowSchema` rows),
 *   `POST /users/invite` from `InvitationIssued` (`phase1.ts`), `POST /users/{id}/reverify`
 *   and `POST /users/{id}/offboard` from `ExternalUserService` (both return the updated
 *   `ExternalRepRow`), `GET /delegations` from `DelegationController.list`, and the error
 *   envelopes verbatim from `validation.pipe.ts` and `external.service.ts`. A spec that
 *   passes against a shape the server never sends has proved nothing.
 *
 *   The list is paged and the four counters are server totals over the filtered set. The
 *   status, client, and search controls therefore change the request, not a local slice of
 *   the rows that happened to arrive.
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const A18 = screenDef('A-18')

// ── the fixture ─────────────────────────────────────────────────────────────
//
// Written as of **2026-09-03**: every `days_to_due` below is the whole-day count from
// that day to that row's `reverify_due_at`, exactly as `mapRep()` computes it. The
// fixture is internally consistent on purpose — a payload the server could not produce
// proves nothing — which also means a screen that recomputes the countdown locally
// passes these assertions on one single day of the year and fails on all the others.
// That is the shape of the bug, not a flaw in the fixture.

const CL01 = '01CLIENT00000000000000001'
const CL02 = '01CLIENT00000000000000002'
const CL03 = '01CLIENT00000000000000003'
const CL05 = '01CLIENT00000000000000005'

const CL01_NAME = 'شركة مصانع الإسمنت — سمنترا'
const CL02_NAME = 'شركة مناجم الفوسفات الأردنية'
const CL03_NAME = 'المثلث الذهبي للخدمات اللوجستية'
const CL05_NAME = 'مصانع التضامن'

const WISAM = '01USER0000000000000000101'
const RASHA = '01USER0000000000000000102'
const BASHAR = '01USER0000000000000000103'
const HANI = '01USER0000000000000000104'
const NISREEN = '01USER0000000000000000105'
const IYAD = '01USER0000000000000000106'

const HR = '01USER0000000000000000001'

/**
 * The CL-03 invitation of gate.md §3.11, caught at its first state.
 *
 * `verified_at`, `reverify_due_at` and `days_to_due` are ALL null: an invited rep has an
 * invitation, not yet a clock — the clock starts at `accept-invitation`, which is also
 * when the 90 days are counted from. `invitation_expires_at` is the 72 h the invitation
 * itself lives (`external_user_link`, spec §2.5); a rep who waits four days gets a dead
 * link, and if the screen does not show that date nobody can tell a fresh invitation
 * from a spent one.
 *
 * `sponsor_contact` is null because nobody at the client has vouched yet — and note
 * what a sponsor IS here: a person at the CLIENT, free text, not one of Tajwal's own
 * users. The prototype's «الراعي الداخلي» column names Tajwal staff, which is the wrong
 * person entirely.
 */
const wisamInvited: ExternalRepRow = {
  user_account_id: WISAM,
  client_id: CL03,
  client_name_ar: CL03_NAME,
  login: 'w.alturk',
  display_name: 'وسام الترك',
  status: 'invited',
  contact_email: 'w.alturk@goldentriangle.jo',
  sponsor_contact: null,
  verified_at: null,
  reverify_due_at: null,
  reverify_interval_days: 90,
  days_to_due: null,
  invited_by: HR,
  invited_at: '2026-09-02T12:00:00.000Z',
  invitation_expires_at: '2026-09-05T12:00:00.000Z',
  offboarded_at: null,
  offboarded_reason: null,
}

/** Four days from due: the one account the «قريباً» KPI is counting. */
const rashaDueSoon: ExternalRepRow = {
  user_account_id: RASHA,
  client_id: CL01,
  client_name_ar: CL01_NAME,
  login: 'r.momani',
  display_name: 'رشا المومني',
  status: 'active',
  contact_email: 'r.momani@cementra.jo',
  sponsor_contact: 'م. سائدة الحوراني — مديرة الموقع، سمنترا',
  verified_at: '2026-06-09T12:00:00.000Z',
  reverify_due_at: '2026-09-07T12:00:00.000Z',
  reverify_interval_days: 90,
  days_to_due: 4,
  invited_by: HR,
  invited_at: '2026-05-28T12:00:00.000Z',
  invitation_expires_at: null,
  offboarded_at: null,
  offboarded_reason: null,
}

/** The ordinary case: verified last month, nothing to do about him. */
const basharActive: ExternalRepRow = {
  user_account_id: BASHAR,
  client_id: CL02,
  client_name_ar: CL02_NAME,
  login: 'b.azzam',
  display_name: 'بشار العزام',
  status: 'active',
  contact_email: 'b.azzam@jpmc.com.jo',
  sponsor_contact: 'أ. منال الرواشدة — الموارد البشرية، الفوسفات',
  verified_at: '2026-08-07T12:00:00.000Z',
  reverify_due_at: '2026-11-05T12:00:00.000Z',
  reverify_interval_days: 90,
  days_to_due: 63,
  invited_by: HR,
  invited_at: '2025-11-02T12:00:00.000Z',
  invitation_expires_at: null,
  offboarded_at: null,
  offboarded_reason: null,
}

/**
 * Silence deactivated this one. Nobody re-verified, the due date passed, the daily
 * `external-reverify-lapse` job suspended him — 87 days ago and counting. The account is
 * `suspended`, not `active-but-late`: there is no such state, and a screen that renders
 * one is a screen on which an ex-employee of the client still looks entitled to approve.
 */
const haniLapsed: ExternalRepRow = {
  user_account_id: HANI,
  client_id: CL02,
  client_name_ar: CL02_NAME,
  login: 'h.shobaki',
  display_name: 'هاني الشوبكي',
  status: 'suspended',
  contact_email: 'h.shobaki@jpmc.com.jo',
  sponsor_contact: 'أ. منال الرواشدة — الموارد البشرية، الفوسفات',
  verified_at: '2026-03-10T12:00:00.000Z',
  reverify_due_at: '2026-06-08T12:00:00.000Z',
  reverify_interval_days: 90,
  days_to_due: -87,
  invited_by: HR,
  invited_at: '2025-12-01T12:00:00.000Z',
  invitation_expires_at: null,
  offboarded_at: null,
  offboarded_reason: null,
}

/**
 * The last clause of gate.md §3.11, seen from the browser: the CL-03 commercial contract
 * was back-dated to yesterday, and `cascadeContractExpiry` suspended every rep of that
 * client in the same transaction. Her re-verification is FINE — 45 days to run — and she
 * is suspended anyway.
 *
 * That combination is the whole reason this row is in the fixture. The suspended KPI's
 * context line says «تجاوزوا موعد إعادة التحقق», and for her that sentence is false; a
 * row that also paints her with the overdue treatment tells whoever is looking to go
 * chase a sponsor for a confirmation that would change nothing.
 */
const nisreenContractSuspended: ExternalRepRow = {
  user_account_id: NISREEN,
  client_id: CL03,
  client_name_ar: CL03_NAME,
  login: 'n.dabbas',
  display_name: 'نسرين الدباس',
  status: 'suspended',
  contact_email: 'n.dabbas@goldentriangle.jo',
  sponsor_contact: 'م. رائد أبو حمدة — مدير المستودعات',
  verified_at: '2026-07-20T12:00:00.000Z',
  reverify_due_at: '2026-10-18T12:00:00.000Z',
  reverify_interval_days: 90,
  days_to_due: 45,
  invited_by: HR,
  invited_at: '2026-04-11T12:00:00.000Z',
  invitation_expires_at: null,
  offboarded_at: null,
  offboarded_reason: null,
}

/**
 * Offboarded in March, and the row is still here: archival, never deletion (INV-10). His
 * clock ran out months ago, which is exactly why the screen must not nag about it — the
 * account is closed, and «تجاوز الموعد» on a closed account is noise that hides the two
 * rows where it means something.
 */
const iyadOffboarded: ExternalRepRow = {
  user_account_id: IYAD,
  client_id: CL05,
  client_name_ar: CL05_NAME,
  login: 'e.ghweiri',
  display_name: 'إياد الغويري',
  status: 'deactivated',
  contact_email: 'e.ghweiri@tadamon.jo',
  sponsor_contact: 'أ. ديمة السقا — شؤون الموظفين، التضامن',
  verified_at: '2026-01-15T12:00:00.000Z',
  reverify_due_at: '2026-04-15T12:00:00.000Z',
  reverify_interval_days: 90,
  days_to_due: -141,
  invited_by: HR,
  invited_at: '2025-10-05T12:00:00.000Z',
  invitation_expires_at: null,
  offboarded_at: '2026-03-02T12:00:00.000Z',
  offboarded_reason: 'مغادرة الموظف لشركة العميل — بلاغ من مدير المستودعات',
}

const REPS: ExternalRepRow[] = [
  wisamInvited,
  rashaDueSoon,
  basharActive,
  haniLapsed,
  nisreenContractSuspended,
  iyadOffboarded,
]

/** The list envelope every list endpoint returns (CONVENTIONS §4, `ListResponse`). */
const listOf = <T,>(rows: T[], totals: Record<string, number> = {}) => ({
  rows,
  total_row_count: rows.length,
  totals,
})

const externalTotals = (rows: ExternalRepRow[]): ExternalUserListTotals => ({
  active_count: rows.filter((row) => row.status === 'active').length,
  suspended_count: rows.filter((row) => row.status === 'suspended').length,
  invited_count: rows.filter((row) => row.status === 'invited').length,
  due_soon_count: rows.filter((row) => row.status === 'active' && row.days_to_due !== null && row.days_to_due <= 7).length,
})

const externalList = (rows: ExternalRepRow[]) => listOf(rows, externalTotals(rows))

const delegationList = (rows: DelegationRow[]) => {
  const totals: DelegationListTotals = { open_count: rows.filter((row) => row.revoked_at === null).length }
  return listOf(rows, totals)
}

// ── delegations: real rows, no verbs (spec §4's deviation table) ─────────────
//
// `delegation` is a TABLE plus its CRUD in phase 1; nothing consults it, and the
// approval path that HONOURS it is phase 6. The row carries both display names because
// "U-114 → U-131" is not a sentence anyone can check — but only `scope_ref` and
// `station_id` as ids, with no names, which is a phase-6 gap the tab's callout owns.

const DLG_ACTIVE = '01DLG00000000000000000401'
const DLG_SCHEDULED = '01DLG00000000000000000402'
const DLG_REVOKED = '01DLG00000000000000000403'
const SCOPE_JPMC = '01SITE0000000000000JPMC01'
const SCOPE_CEM = '01SITE00000000000000CEM01'

const DELEGATIONS: DelegationRow[] = [
  {
    id: DLG_ACTIVE,
    from_user_id: '01USER0000000000000000011',
    from_display_name: 'أحمد الرياحي',
    to_user_id: '01USER0000000000000000012',
    to_display_name: 'فادي النسور',
    scope_ref: SCOPE_JPMC,
    station_id: null,
    from_date: '2026-08-28',
    to_date: '2026-09-10',
    reason: 'إجازة سنوية — 12 يوماً',
    created_by: HR,
    created_at: '2026-08-24T12:00:00.000Z',
    revoked_at: null,
    revoked_by: null,
    revoked_reason: null,
  },
  {
    id: DLG_SCHEDULED,
    from_user_id: '01USER0000000000000000013',
    from_display_name: 'م. خلدون المجالي',
    to_user_id: '01USER0000000000000000014',
    to_display_name: 'م. عاطف الدروبي',
    scope_ref: SCOPE_CEM,
    station_id: '01STATION000000000000ENG1',
    from_date: '2026-09-20',
    to_date: '2026-09-30',
    reason: 'دورة تدريبية خارج الأردن',
    created_by: HR,
    created_at: '2026-08-30T12:00:00.000Z',
    revoked_at: null,
    revoked_by: null,
    revoked_reason: null,
  },
  {
    // Revoked, and still listed: a delegation that was used and then deleted is an
    // approval nobody can account for (`delegation.controller.ts`).
    id: DLG_REVOKED,
    from_user_id: '01USER0000000000000000015',
    from_display_name: 'سامي العبادي',
    to_user_id: '01USER0000000000000000016',
    to_display_name: 'ماهر الحياري',
    scope_ref: SCOPE_CEM,
    station_id: null,
    from_date: '2026-07-01',
    to_date: '2026-07-15',
    reason: 'مغادرة مؤقتة للعلاج',
    created_by: HR,
    created_at: '2026-06-25T12:00:00.000Z',
    revoked_at: '2026-07-06T12:00:00.000Z',
    revoked_by: HR,
    revoked_reason: 'عاد المفوِّض من الإجازة مبكراً',
  },
]

// ── the responses the mutations hand back ───────────────────────────────────

/**
 * `POST /users/invite` → `InvitationIssued` (`phase1.ts`): the created `UserRow`, the
 * one-time token, and when it expires. The token is a live secret; only its HASH is
 * stored server-side, and this file deliberately asserts nothing about whether the
 * screen shows it — see the report.
 */
const INVITATION_ISSUED = {
  user: {
    id: '01USER0000000000000000107',
    realm: 'external',
    login: 'm.qatawneh',
    display_name: 'مهند القطاونة',
    status: 'invited',
    legal_entity_id: 'TAJWAL',
    person_id: null,
    client_id: CL03,
    last_login_at: null,
    created_at: '2026-09-03T12:00:00.000Z',
    is_self: false,
    roles: [
      {
        role_id: '01ROLE0000000000000000009',
        code: 'external_client_rep',
        name_ar: 'ممثل العميل',
        valid_from: '2026-09-03',
        valid_to: null, withdrawn_at: null,
      },
    ],
    scopes: [{ scope_kind: 'client', scope_ref: CL03, valid_from: '2026-09-03', valid_to: null, withdrawn_at: null }],
  },
  token: 'INVITE-TOKEN-01JQ8Z6W3K4M5N6P7R8S9T',
  expiresAt: '2026-09-06T12:00:00.000Z',
}

/** The row `GET /users/external` returns for مهند once the invitation exists. */
const muhannadInvited: ExternalRepRow = {
  user_account_id: INVITATION_ISSUED.user.id,
  client_id: CL03,
  client_name_ar: CL03_NAME,
  login: 'm.qatawneh',
  display_name: 'مهند القطاونة',
  status: 'invited',
  contact_email: 'm.qatawneh@goldentriangle.jo',
  sponsor_contact: null,
  verified_at: null,
  reverify_due_at: null,
  reverify_interval_days: 90,
  days_to_due: null,
  invited_by: HR,
  invited_at: '2026-09-03T12:00:00.000Z',
  invitation_expires_at: '2026-09-06T12:00:00.000Z',
  offboarded_at: null,
  offboarded_reason: null,
}

/**
 * `POST /users/{id}/reverify` → the updated `ExternalRepRow`. Advanced from NOW by the
 * interval — never from the old due date, which would let a late confirmation quietly
 * buy back the days nobody was watching (`external.service.ts`).
 */
const rashaReverified: ExternalRepRow = {
  ...rashaDueSoon,
  verified_at: '2026-09-03T12:00:00.000Z',
  reverify_due_at: '2026-12-02T12:00:00.000Z',
  days_to_due: 90,
}

/** `POST /users/{id}/offboard` → the updated row: deactivated, with the reason on it. */
const basharOffboarded: ExternalRepRow = {
  ...basharActive,
  status: 'deactivated',
  offboarded_at: '2026-09-03T12:00:00.000Z',
  offboarded_reason: 'انتهاء العقد التجاري — تبليغ من العميل',
}

// ── the error envelopes, verbatim ───────────────────────────────────────────

/**
 * `validation.pipe.ts`, 422, when `inviteUserSchema`'s `superRefine` fires. The realm
 * law is the reason that refinement exists: an external account with no client is an
 * identity whose data scope resolves to nothing in particular — a portal login that can
 * see rows nobody decided it should see — and a STAFF account WITH a client is the quiet
 * half, an internal account a later scope join will treat as a customer's.
 */
const CLIENT_REQUIRED = {
  code: 'ValidationFailed',
  message_ar: 'فشل التحقق من صحة الطلب',
  message_en:
    'request body failed validation: client_id: an external account belongs to a client: client_id is required',
  details: {
    fields: [
      {
        path: 'client_id',
        code: 'custom',
        message_ar: 'فشل التحقق من صحة الحقل',
        message_en: 'an external account belongs to a client: client_id is required',
      },
    ],
  },
  trace_id: '01TRACE0000000000000000101',
}

/**
 * `permission.guard.ts`'s refusal, 403, message and details verbatim: the signed-in
 * administrator does not hold `iam.external.reverify`. This is the refusal the UI cannot
 * pre-empt — whatever it knew about the session when the page loaded — and the one the
 * screen has to survive without moving anything.
 */
const REVERIFY_DENIED = {
  code: 'PermissionDenied',
  message_ar: 'ليست لديك صلاحية لهذا الإجراء',
  message_en: 'this action requires one of: iam.external.reverify',
  details: { required: ['iam.external.reverify'] },
  trace_id: '01TRACE0000000000000000102',
}

// ── the fetch stub ──────────────────────────────────────────────────────────

type Reply = { status?: number; body: unknown }
type Route = {
  method: string
  path: RegExp
  reply: Reply | ((match: RegExpExecArray, init: RequestInit) => Reply)
}

let routes: Route[] = []
let calls: Array<{ method: string; url: string; init: RequestInit }> = []

/** Later registrations win, so a test can override a default without unstubbing. */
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
      const { status = 200, body } =
        typeof route.reply === 'function' ? route.reply(match, init) : route.reply
      // A response FACTORY, not a shared response: a body stream can be consumed once,
      // and a real `fetch` hands back a fresh object per call
      // (`app/test/api-client.spec.ts`). Two components reading the same query must not
      // make the second one look broken.
      return Promise.resolve(
        new Response(JSON.stringify(body), {
          status,
          headers: { 'content-type': 'application/json' },
        }),
      )
    }

    // Nothing in this file answers that request. Returned as an envelope rather than
    // thrown, so the failure shows up as an unhandled route in the message instead of
    // being flattened into the client's generic NetworkError.
    return Promise.resolve(
      new Response(
        JSON.stringify({
          code: 'NoRouteInSpec',
          message_ar: 'لا يوجد ردّ معرّف لهذا الطلب في هذا الاختبار',
          message_en: `a18.spec.tsx has no route for ${method} ${url}`,
        }),
        { status: 501, headers: { 'content-type': 'application/json' } },
      ),
    )
  })
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/**
 * The seeded starting state.
 *
 * `GET /api/clients` is served although §4 lists it under A-1, not A-18: the invite
 * modal has to be able to name a client that has no rep yet, and the reps rows only
 * carry the clients that already do. Nothing below asserts on that request — it is here
 * so the picker has a catalogue, and the wiring lane may source the options from either
 * place.
 */
function serveSeededState() {
  serve('GET', /^\/api\/users\/external(?:\?.*)?$/, (match) => {
    const query = new URL(match[0], 'http://tajwal.test').searchParams
    const q = query.get('q')?.trim().toLocaleLowerCase() ?? ''
    const rows = REPS.filter((rep) => {
      if (query.get('status') && rep.status !== query.get('status')) return false
      if (query.get('client') && rep.client_id !== query.get('client')) return false
      if (q && ![rep.display_name, rep.login, rep.contact_email].some((value) => value.toLocaleLowerCase().includes(q))) return false
      return true
    })
    return { body: externalList(rows) }
  })
  serve('GET', /^\/api\/delegations(?:\?.*)?$/, { body: delegationList(DELEGATIONS) })
  serve('GET', /^\/api\/clients(\?|$)/, {
    body: listOf(
      [
        { id: CL01, code: 'CL-01', name_ar: CL01_NAME },
        { id: CL02, code: 'CL-02', name_ar: CL02_NAME },
        { id: CL03, code: 'CL-03', name_ar: CL03_NAME },
        { id: CL05, code: 'CL-05', name_ar: CL05_NAME },
      ].map((client) => ({
        ...client,
        legal_entity_id: 'TAJWAL',
        name_en: null,
        tags: [],
        status: 'active',
        archived_at: null,
        created_by: 'seed',
        created_at: '2026-01-04T07:00:00.000Z',
      })),
    ),
  })
}

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[A18.path]}>
        <A18ExternalUsers screen={A18} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

// ── locating things ─────────────────────────────────────────────────────────

function headerOf(init: RequestInit, name: string): string | undefined {
  return new Headers(init.headers as HeadersInit | undefined).get(name) ?? undefined
}

function callsTo(method: string, pattern: RegExp) {
  return calls.filter((call) => call.method === method && pattern.test(call.url))
}

function bodyOf(call: { init: RequestInit } | undefined): Record<string, unknown> {
  return JSON.parse(String(call?.init.body ?? '{}')) as Record<string, unknown>
}

/** The whole page as one whitespace-normalised string, for count phrasings. */
function pageText(): string {
  return (document.body.textContent ?? '').replace(/\s+/g, ' ')
}

/**
 * A table row located by the name in it. Rows are found by display name because that is
 * what an administrator is looking at: `user_account_id` is a ULID nobody reads.
 */
function rowFor(name: string): HTMLElement {
  const row = screen
    .getAllByRole('row')
    .find((candidate) => (candidate.textContent ?? '').includes(name))
  if (!row) {
    throw new Error(
      `A-18 shows no row for «${name}» — the list is not reading GET /api/users/external`,
    )
  }
  return row
}

function hasRowFor(name: string): boolean {
  return screen.getAllByRole('row').some((row) => (row.textContent ?? '').includes(name))
}

/**
 * Every number in this UI renders through `<Num>` / `<Code>` / the `.num` class —
 * monospace and LTR-isolated inside the Arabic page (DS-11 / DS-51). So "the row shows
 * 4" is asked as "one of this row's numeric spans is exactly 4", which checks the value
 * and the treatment in one go and does not care where in the cell it sits.
 */
function numbersIn(el: HTMLElement): string[] {
  return Array.from(el.querySelectorAll('.num')).map((node) => (node.textContent ?? '').trim())
}

/**
 * A KPI tile by its label. `KpiCard` renders `micro` label → `text-2xl` value → context,
 * and the context line of some tiles contains numbers of its own, so the VALUE is read
 * from the value node rather than from the tile as a whole.
 */
function kpiValue(label: RegExp): string {
  const heading = screen
    .getAllByText(label)
    .find((node) => node.closest('.card') !== null)
  const tile = heading?.closest('.card') ?? null
  if (!tile) throw new Error(`A-18 has no KPI tile labelled ${label.source}`)
  const value = tile.querySelector('.text-2xl')
  if (!value) throw new Error(`the KPI tile ${label.source} renders no value`)
  return (value.textContent ?? '').trim()
}

/** Switch tabs. The strip is `Tabs`; each tab is a button carrying its label. */
function openTab(label: RegExp) {
  fireEvent.click(screen.getByRole('button', { name: label }))
}

/**
 * The reps tab's status filter — the `<select>` that offers «موقوف». Its value is sent to
 * `GET /users/external`, alongside the other server-side set filters.
 */
function statusFilter(): HTMLSelectElement {
  const found = Array.from(document.querySelectorAll('select')).find((select) =>
    Array.from(select.options).some((option) => option.textContent?.trim() === 'موقوف'),
  )
  if (!found) throw new Error('the reps tab offers no status filter')
  return found
}

/**
 * A form control by the label above it. `Field` renders `<div><label>…</label>{control}`
 * — the label does not wrap the control and carries no `htmlFor` — so an accessible-name
 * lookup is tried first and the container walk is the fallback. Either markup satisfies
 * this; what it will not tolerate is the field being absent.
 */
function fieldControl(label: RegExp, what: string): HTMLElement {
  const [labelled] = screen.queryAllByLabelText(label)
  if (labelled) return labelled as HTMLElement
  const tag = Array.from(document.querySelectorAll('label')).find((node) =>
    label.test(node.textContent ?? ''),
  )
  const control = tag?.parentElement?.querySelector('input, select, textarea')
  if (!control) {
    throw new Error(
      `${what} has no «${label.source}» field — the API needs that value and nothing on ` +
        'screen collects it',
    )
  }
  return control as HTMLElement
}

/** Pick a `<select>` option by the text a human reads, never by a value it cannot see. */
function chooseOption(select: HTMLElement, label: RegExp, what: string) {
  const options = Array.from((select as HTMLSelectElement).options)
  const option = options.find((candidate) => label.test(candidate.textContent ?? ''))
  if (!option) {
    throw new Error(`${what} offers no option matching ${label.source} — it lists: ${options
      .map((candidate) => candidate.textContent)
      .join(' | ')}`)
  }
  fireEvent.change(select, { target: { value: option.value } })
}

/** Open the invitation modal. The control is the reps card's primary action. */
function openInvite() {
  fireEvent.click(screen.getByRole('button', { name: /دعوة ممثل/ }))
}

/**
 * Fill the invitation with what `POST /users/invite` requires of the browser: who the
 * person is, which client he belongs to, and where the one-time link is to be sent.
 * `login` is deliberately not given a field of its own — the schema needs one, but
 * deriving it from the address is a legitimate choice and this spec does not make it.
 */
function fillInvite(values: { name: string; client: RegExp; email: string }) {
  fireEvent.change(fieldControl(/الاسم/, 'the invitation'), {
    target: { value: values.name },
  })
  chooseOption(
    fieldControl(/العميل/, 'the invitation'),
    values.client,
    "the invitation's client picker",
  )
  fireEvent.change(fieldControl(/البريد|الإيميل/, 'the invitation'), {
    target: { value: values.email },
  })
}

function submitInvite() {
  fireEvent.click(screen.getByRole('button', { name: /إرسال الدعوة/ }))
}

/** The row's own re-verify action — one click, no dialogue (see the case below). */
function reverify(name: string) {
  fireEvent.click(within(rowFor(name)).getByRole('button', { name: /إعادة التحقق/ }))
}

function openOffboard(name: string) {
  fireEvent.click(within(rowFor(name)).getByRole('button', { name: /إنهاء الخدمة/ }))
}

function confirmOffboard() {
  fireEvent.click(screen.getByRole('button', { name: /تأكيد إنهاء الخدمة/ }))
}

/** The reason control inside the offboarding dialogue. */
function offboardReason(): HTMLElement {
  return fieldControl(/سبب/, 'the offboarding dialogue')
}

/**
 * Leave the offboarding reason empty. A `<select>` is cleared through its own blank
 * option; a screen that offers none has prefilled the reason, and a prefilled reason is
 * not a stated one — «مطلوب» has to mean more than a non-empty string or the field fills
 * with «تعديل» (PD-44, `requireReason`).
 */
function clearReason(control: HTMLElement) {
  if (control instanceof HTMLSelectElement) {
    const blank = Array.from(control.options).find((option) => option.value.trim() === '')
    if (!blank) {
      throw new Error(
        'the offboarding dialogue prefills its reason and offers no blank option — nobody ' +
          'ever states one, so PD-44 is satisfied by the form rather than by the operator',
      )
    }
    fireEvent.change(control, { target: { value: blank.value } })
    return
  }
  fireEvent.change(control, { target: { value: '   ' } })
}

// ── the reps list (spec §5, screens.md A-18) ────────────────────────────────

describe('the reps tab comes from GET /api/users/external', () => {
  it('asks the server for the external users and renders the rows it sent', async () => {
    serveSeededState()
    mount()

    await waitFor(() =>
      expect(
        callsTo('GET', /^\/api\/users\/external(\?|$)/).length,
        'A-18 never asked for GET /api/users/external — it is still reading INITIAL_REPS',
    ).toBeGreaterThan(0),
    )
    expect(callsTo('GET', /^\/api\/users\/external\?page=1&limit=50$/)[0]?.url).toBe('/api/users/external?page=1&limit=50')

    const row = await waitFor(() => rowFor('رشا المومني'))
    // The tab lists reps ACROSS clients, so a row that does not say whose rep this is
    // cannot be read at all — which is why `client_name_ar` is on the row rather than
    // left to a lookup the browser does not have.
    expect(row.textContent).toContain(CL01_NAME)
    // And the contact address, because that is where the invitation link and the lapse
    // warning go: a reps tab that never shows it cannot answer "did the email bounce".
    // Asked of the page rather than of the row — whether it earns a column or sits in a
    // detail line is a layout decision, whether it is reachable at all is not.
    expect(pageText()).toContain('r.momani@cementra.jo')
    expect(hasRowFor('بشار العزام')).toBe(true)
    expect(hasRowFor('إياد الغويري')).toBe(true)
  })

  it('has no trace of the prototype roster left in it', async () => {
    serveSeededState()
    mount()
    await waitFor(() => rowFor('رشا المومني'))

    // `م. زياد حدادين` and the ten `ER-*` reps exist only in `A18ExternalUsers.tsx`'s
    // module-level `INITIAL_REPS`. CONVENTIONS §6 is explicit that a wired screen
    // DELETES its fake-data fallback rather than commenting it out, and this is why: a
    // screen that falls back on a stale roster shows an account that was offboarded in
    // March next to one that is live, with nothing to tell them apart.
    expect(
      screen.queryAllByText('م. زياد حدادين'),
      'the prototype roster is still being rendered — the screen is reading INITIAL_REPS',
    ).toHaveLength(0)
    expect(screen.queryAllByText('سليم بني هاني')).toHaveLength(0)

    // The «نطاق الاعتماد» column has no source at all: `externalRepRowSchema` carries no
    // approval scope, so every scope string on this screen today is invented. An
    // invented scope on a real account is a promise about what that person may approve.
    expect(
      screen.queryAllByText(/اعتماد كشوف الدوام/),
      'the invented per-rep approval scopes survived the wiring',
    ).toHaveLength(0)
  })

  it('renders every account status in Arabic and never leaks the raw enum', async () => {
    serveSeededState()
    mount()
    await waitFor(() => rowFor('رشا المومني'))

    // `user_account.status` is `invited | active | suspended | deactivated` (the CHECK in
    // 0005_iam.sql). All four reach this list, and all four are words no Arabic-speaking
    // administrator should ever be shown.
    for (const status of ['invited', 'active', 'suspended', 'deactivated']) {
      expect(
        screen.queryAllByText(new RegExp(status)),
        `«${status}» is being shown to the user instead of its Arabic label`,
      ).toHaveLength(0)
    }
    expect(within(rowFor('وسام الترك')).getByText('مدعو')).toBeTruthy()
    expect(within(rowFor('رشا المومني')).getByText('نشط')).toBeTruthy()
    expect(within(rowFor('هاني الشوبكي')).getByText('موقوف')).toBeTruthy()
    expect(within(rowFor('إياد الغويري')).getByText('أُنهي')).toBeTruthy()
  })

  it('names the sponsor at the client, and says so when there is none', async () => {
    serveSeededState()
    mount()
    await waitFor(() => rowFor('رشا المومني'))

    // `sponsor_contact` is free text naming a person at the CLIENT — the one who vouches
    // that this account still belongs to somebody who works there. The prototype's
    // «الراعي الداخلي» column names Tajwal's own staff, which inverts the control: the
    // whole point of §5.8 is that Tajwal cannot know, and asks.
    expect(rowFor('رشا المومني').textContent).toContain('م. سائدة الحوراني')
    expect(
      screen.queryAllByText('ريم الشوابكة'),
      'Tajwal staff are still being shown as the sponsors of client accounts',
    ).toHaveLength(0)

    // A null sponsor is a real state — nobody has vouched for this invitation yet — and
    // it has to read as a stated gap, not as a cell that failed to render.
    const invited = rowFor('وسام الترك')
    expect(
      (invited.textContent ?? '').trim().length,
      'the un-sponsored row rendered nothing where the sponsor goes',
    ).toBeGreaterThan(0)
    expect(invited.textContent).not.toMatch(/null|undefined/)
  })

  it('states the count the server computed', async () => {
    serveSeededState()
    mount()
    await waitFor(() => rowFor('رشا المومني'))

    // INV-9. `external.list()` counts with a separate `count(*)` over the same predicate
    // rather than measuring the array it is about to return, precisely so the number the
    // footer states is never "however many rows arrived". Both count phrasings in the
    // design system — `RowCount`'s «محسوب عن N …» and `DataTable`'s footer «الإجمالي عن
    // N …» — are primitives this task may not edit, so one of them must be fed
    // `total_row_count`.
    expect(pageText(), 'the reps list states no row count at all').toMatch(
      /(محسوب عن|الإجمالي عن) 6/,
    )
  })

  it('sends the status filter to the server and reads the filtered totals', async () => {
    serveSeededState()
    mount()
    await waitFor(() => rowFor('رشا المومني'))

    fireEvent.change(statusFilter(), { target: { value: 'موقوف' } })

    await waitFor(() =>
      expect(hasRowFor('إياد الغويري'), 'the status filter filtered nothing').toBe(false),
    )
    expect(hasRowFor('هاني الشوبكي')).toBe(true)
    expect(hasRowFor('نسرين الدباس')).toBe(true)
    expect(callsTo('GET', /^\/api\/users\/external\?status=suspended&page=1&limit=50$/).length).toBeGreaterThan(0)

    expect(
      pageText(),
      'filtering the list did not read the server total for the filtered set',
    ).toMatch(/(محسوب عن|الإجمالي عن) 2/)
  })
})

// ── the re-verification clock (spec §2.5 · gate.md §3.11) ───────────────────

describe('the re-verification clock', () => {
  it('shows an invited rep an invitation and no countdown, and says when the link dies', async () => {
    serveSeededState()
    mount()

    const row = await waitFor(() => rowFor('وسام الترك'))

    // gate.md §3.11's first state. `reverify_due_at` and `days_to_due` are both null
    // until somebody accepts: the 90 days are counted from acceptance, not from the
    // invitation. A screen that hands a null date to `fmtDate` prints the raw string or
    // «Invalid Date»; one that coerces it prints 01/01/1970 or today, and every one of
    // those tells an administrator that a clock is running on an account nobody has
    // logged into yet.
    expect(row.textContent, 'a null due date was rendered as a date anyway').not.toMatch(
      /Invalid Date|NaN|1970/,
    )
    expect(numbersIn(row), 'an invited rep was given a days-to-due countdown').not.toContain('0')

    // What the row DOES have to say is when the invitation itself expires — 72 h,
    // `invitation_expires_at`. Without it a spent invitation and a fresh one look
    // identical, and the rep who waited four days is told only that the link "did not
    // work".
    expect(
      row.textContent,
      'the invitation does not say when it expires — a dead link is indistinguishable from a live one',
    ).toContain('05/09/2026')
  })

  it('renders the days-to-due the server computed instead of counting down in the browser', async () => {
    serveSeededState()
    mount()

    const row = await waitFor(() => rowFor('رشا المومني'))

    // `days_to_due` is whole days to `reverify_due_at` in Asia/Amman, computed in
    // `mapRep()` from the injected clock. The lapse job counts in Amman too; a browser
    // that subtracts two dates in its own timezone is one day out for half the world and
    // disagrees with the job that will actually suspend the account.
    expect(
      numbersIn(row),
      "the row is not showing the server's days_to_due — it is counting the days itself",
    ).toContain('4')
    expect(row.textContent).toContain('07/09/2026')
  })

  it('reads an overdue account as overdue and as suspended, not as active and late', async () => {
    serveSeededState()
    mount()

    const row = await waitFor(() => rowFor('هاني الشوبكي'))

    // Silence deactivates. Nobody confirmed, the date passed, the daily
    // `external-reverify-lapse` job set `status = 'suspended'` with an audit event. There
    // is no "active but overdue" state to render, and rendering one leaves an
    // ex-employee of the client looking entitled to approve a timesheet.
    expect(within(row).getByText('موقوف')).toBeTruthy()
    expect(
      row.textContent,
      'the lapsed account carries no overdue treatment — it reads like any other row',
    ).toMatch(/تجاوز/)
    expect(within(row).queryAllByText('نشط')).toHaveLength(0)
  })

  it('does not blame a contract-suspended rep for a lapse she did not have', async () => {
    serveSeededState()
    mount()

    const row = await waitFor(() => rowFor('نسرين الدباس'))

    // The last clause of gate.md §3.11: the CL-03 contract's `valid_to` was moved into
    // the past and `cascadeContractExpiry` suspended every rep of that client in the same
    // transaction. Her `days_to_due` is +45 — the clock is fine and the contract is not.
    expect(within(row).getByText('موقوف')).toBeTruthy()
    expect(numbersIn(row)).toContain('45')
    expect(
      row.textContent,
      'a rep suspended by contract expiry is being reported as having missed a re-verification',
    ).not.toMatch(/تجاوز/)
  })

  it('leaves an offboarded account off the clock entirely', async () => {
    serveSeededState()
    mount()

    const row = await waitFor(() => rowFor('إياد الغويري'))

    // His `days_to_due` is −141 and it means nothing: the account was closed in March.
    // An overdue nag on a closed account is noise, and noise is what hides the two rows
    // where the same nag means something.
    expect(row.textContent).not.toMatch(/تجاوز/)
    expect(numbersIn(row)).not.toContain('141')
    // What it must show instead is why it closed — the reason the server recorded, not a
    // reason this screen reconstructed.
    expect(row.textContent).toContain('مغادرة الموظف لشركة العميل')
  })

  it('counts the KPI tiles off the statuses and countdowns the server sent', async () => {
    serveSeededState()
    mount()
    await waitFor(() => rowFor('رشا المومني'))

    // Six accounts: one invited, two active, two suspended, one deactivated — and of the
    // two active ones exactly one (رشا, 4 days) falls inside the seven-day window. Today
    // every one of these numbers is derived from `INITIAL_REPS` against a hard-coded
    // `TODAY = '2026-08-26'`, which is the same class of error as the countdown: an
    // aggregate over data the server did not send, presented as the state of the system.
    expect(kpiValue(/ممثلون نشطون/), 'the active KPI is not counting the API rows').toBe('2')
    expect(kpiValue(/موقوفون/)).toBe('2')
    expect(kpiValue(/دعوات معلَّقة/)).toBe('1')
    expect(
      kpiValue(/بانتظار إعادة التحقق/),
      "the due-soon KPI is not reading days_to_due — it is re-deriving the window in the browser",
    ).toBe('1')
  })
})

// ── re-verify: only the server advances the clock ───────────────────────────

describe('re-verification', () => {
  it('posts to /users/{id}/reverify on one click, with an Idempotency-Key', async () => {
    serveSeededState()
    serve('POST', new RegExp(`^/api/users/${RASHA}/reverify$`), { body: rashaReverified })

    mount()
    await waitFor(() => rowFor('رشا المومني'))
    reverify('رشا المومني')

    const [call] = await waitFor(() => {
      const posts = callsTo('POST', /\/reverify$/)
      if (posts.length === 0) throw new Error('the re-verify control sent nothing')
      return posts
    })
    expect(call?.url).toBe(`/api/users/${RASHA}/reverify`)
    // A double-click on a slow connection must not advance the clock twice.
    expect(headerOf(call?.init ?? {}, 'Idempotency-Key')).toBeTruthy()

    // ONE click, deliberately: `reverifyUserSchema` carries no `reason` because
    // re-verification is the routine act that keeps an account alive, and demanding prose
    // for the routine act is how a control becomes a formality — the sponsor stops
    // answering and the account lapses for want of a sentence. Who confirmed and when is
    // the audit event, and that is the fact anybody will actually ask for.
    expect(
      callsTo('POST', /\/reverify$/),
      'the re-verify action fired more than once for a single click',
    ).toHaveLength(1)
    expect(bodyOf(call)).toHaveProperty('sponsor_contact')
  })

  it('shows the due date the server came back with, never one it worked out itself', async () => {
    serveSeededState()

    let reverified = false
    serve('GET', /^\/api\/users\/external(\?|$)/, () => ({
      body: externalList(REPS.map((rep) => (reverified && rep.user_account_id === RASHA ? rashaReverified : rep))),
    }))
    serve('POST', new RegExp(`^/api/users/${RASHA}/reverify$`), () => {
      reverified = true
      return { body: rashaReverified }
    })

    mount()
    await waitFor(() => rowFor('رشا المومني'))
    reverify('رشا المومني')

    // The server advances `reverify_due_at` from NOW by `reverify_interval_days`, never
    // from the old due date — a late confirmation must not buy back the days nobody was
    // watching. A screen that adds 90 to the date on screen gets a different answer
    // whenever the confirmation is late, and it is always the more generous one.
    await waitFor(() =>
      expect(
        numbersIn(rowFor('رشا المومني')),
        'the countdown did not take the number the server returned',
      ).toContain('90'),
    )
    expect(numbersIn(rowFor('رشا المومني'))).not.toContain('4')
  })

  it('leaves the countdown exactly where it was when the server refuses', async () => {
    serveSeededState()
    serve('POST', new RegExp(`^/api/users/${RASHA}/reverify$`), {
      status: 403,
      body: REVERIFY_DENIED,
    })

    mount()
    await waitFor(() => rowFor('رشا المومني'))
    reverify('رشا المومني')

    await waitFor(() =>
      expect(
        screen.getAllByText(REVERIFY_DENIED.message_ar).length,
        'the 403 came back and the user was not told what it said',
      ).toBeGreaterThan(0),
    )

    // An optimistic update that survives a refusal IS the screen extending the clock on
    // its own — the one thing this whole lifecycle exists to prevent. Nothing was
    // written, so she is still four days from due and still owed a confirmation.
    const row = rowFor('رشا المومني')
    expect(
      numbersIn(row),
      'a refused re-verification still moved the countdown on screen',
    ).toContain('4')
    expect(within(row).getByText('نشط')).toBeTruthy()
    // The refusal replaces nothing: losing the list to an error page loses every other
    // account that still needs looking at.
    expect(hasRowFor('هاني الشوبكي')).toBe(true)
  })
})

// ── invitation: the realm law (spec §2.5 · gate.md §3.11) ───────────────────

describe('inviting a client representative', () => {
  it('sends realm=external with the client the operator chose', async () => {
    serveSeededState()

    let invited = false
    serve('GET', /^\/api\/users\/external(\?|$)/, () => ({
      body: externalList(invited ? [muhannadInvited, ...REPS] : REPS),
    }))
    serve('POST', /^\/api\/users\/invite$/, () => {
      invited = true
      return { body: INVITATION_ISSUED }
    })

    mount()
    await waitFor(() => rowFor('رشا المومني'))

    openInvite()
    fillInvite({
      name: 'مهند القطاونة',
      client: /المثلث الذهبي/,
      email: 'm.qatawneh@goldentriangle.jo',
    })
    submitInvite()

    const [call] = await waitFor(() => {
      const posts = callsTo('POST', /^\/api\/users\/invite$/)
      if (posts.length === 0) throw new Error('the invitation form sent nothing')
      return posts
    })
    const body = bodyOf(call)

    // The realm law (`inviteUserSchema`'s superRefine): `external` REQUIRES a
    // `client_id`, `staff` refuses one. A-18 is the external door — it invites client
    // representatives and nothing else — so both halves reduce here to one statement:
    // every invitation this screen sends names a client and says which realm it is for.
    // An external account with no client anchors its data scope to nothing in
    // particular, which is a portal login that can see rows nobody decided it should see.
    expect(body['realm'], 'A-18 is inviting into the wrong realm').toBe('external')
    expect(
      body['client_id'],
      'the invitation carries no client — the API refuses it and the account would have no scope',
    ).toBe(CL03)
    expect(body['display_name']).toBe('مهند القطاونة')
    expect(body['contact_email']).toBe('m.qatawneh@goldentriangle.jo')
    // `login` is required by the schema and may legitimately be derived from the address;
    // what may not happen is it going out blank, because `(realm, login)` is the account's
    // identity.
    expect(String(body['login'] ?? '').trim().length).toBeGreaterThan(0)
    // An invitation that grants no role creates an account that can log in and do
    // nothing, which is indistinguishable to the rep from a broken system.
    expect(Array.isArray(body['roles']) && (body['roles'] as unknown[]).length).toBeTruthy()
    expect(headerOf(call?.init ?? {}, 'Idempotency-Key')).toBeTruthy()

    // The list is the source of truth, so the mutation invalidates it rather than
    // splicing its own response into local state.
    await waitFor(() => expect(hasRowFor('مهند القطاونة')).toBe(true))
    expect(within(rowFor('مهند القطاونة')).getByText('مدعو')).toBeTruthy()
  })

  it('shows the server refusal and keeps the form open with what was typed', async () => {
    serveSeededState()
    serve('POST', /^\/api\/users\/invite$/, { status: 422, body: CLIENT_REQUIRED })

    mount()
    await waitFor(() => rowFor('رشا المومني'))

    openInvite()
    fillInvite({
      name: 'مهند القطاونة',
      client: /المثلث الذهبي/,
      email: 'm.qatawneh@goldentriangle.jo',
    })
    submitInvite()

    await waitFor(() =>
      expect(
        screen.getAllByText(CLIENT_REQUIRED.message_ar).length,
        'the 422 came back and the operator was told nothing',
      ).toBeGreaterThan(0),
    )

    // Nothing was created, so nothing may appear in the list — and the form must still
    // hold what was typed. Closing the modal on a refusal makes the operator retype an
    // invitation the server has already refused once, which is how the same refusal
    // happens three times.
    expect(hasRowFor('مهند القطاونة')).toBe(false)
    expect(
      screen.getAllByDisplayValue('مهند القطاونة').length,
      'the invitation form was cleared by a refusal',
    ).toBeGreaterThan(0)
  })
})

// ── offboarding is sensitive (§5.8, PD-44) ──────────────────────────────────

describe('offboarding', () => {
  it('asks for a reason and sends nothing without one', async () => {
    serveSeededState()
    serve('POST', new RegExp(`^/api/users/${BASHAR}/offboard$`), { body: basharOffboarded })

    mount()
    await waitFor(() => rowFor('بشار العزام'))

    openOffboard('بشار العزام')
    clearReason(offboardReason())
    confirmOffboard()

    // The server refuses too — `requireReason` answers 422 `ReasonRequired` and nothing
    // is written. But a dialogue that looks live, takes the confirmation and only then
    // produces a refusal has walked the operator through a decision the system was never
    // going to accept, and the account it was about is still live in the meantime.
    expect(
      callsTo('POST', /\/offboard$/),
      'an offboarding with no reason was sent to the server',
    ).toHaveLength(0)
    expect(rowFor('بشار العزام').textContent, 'the row changed on a refused offboarding').toContain(
      'نشط',
    )
  })

  it('posts the reason the operator stated, with an Idempotency-Key', async () => {
    serveSeededState()

    let offboarded = false
    serve('GET', /^\/api\/users\/external(\?|$)/, () => ({
      body: externalList(
        REPS.map((rep) => (offboarded && rep.user_account_id === BASHAR ? basharOffboarded : rep)),
      ),
    }))
    serve('POST', new RegExp(`^/api/users/${BASHAR}/offboard$`), () => {
      offboarded = true
      return { body: basharOffboarded }
    })

    mount()
    await waitFor(() => rowFor('بشار العزام'))

    openOffboard('بشار العزام')
    const control = offboardReason()
    if (control instanceof HTMLSelectElement) {
      chooseOption(control, /انتهاء العقد التجاري/, 'the offboarding reason')
    } else {
      fireEvent.change(control, { target: { value: 'انتهاء العقد التجاري — تبليغ من العميل' } })
    }
    confirmOffboard()

    const [call] = await waitFor(() => {
      const posts = callsTo('POST', /\/offboard$/)
      if (posts.length === 0) throw new Error('confirming the offboarding sent nothing')
      return posts
    })
    expect(call?.url).toBe(`/api/users/${BASHAR}/offboard`)

    // §5.8: the reason is the answer to "why did this person stop being able to approve
    // our timesheets", asked months later by somebody who was not in the room. Sending a
    // placeholder to satisfy `reasonText`'s min-3 puts «تعديل» in the audit trail where
    // that answer is supposed to be.
    const reason = String(bodyOf(call)['reason'] ?? '')
    expect(reason.trim().length, 'the offboarding request carries no reason').toBeGreaterThan(2)
    expect(reason).toMatch(/انتهاء العقد التجاري/)
    expect(headerOf(call?.init ?? {}, 'Idempotency-Key')).toBeTruthy()

    await waitFor(() => expect(rowFor('بشار العزام').textContent).toContain('أُنهي'))
  })

  it('does not offer to offboard an account that is already closed', async () => {
    serveSeededState()
    mount()

    const row = await waitFor(() => rowFor('إياد الغويري'))

    // DS-59: a closed record shows its state, not an action that will fail. The row keeps
    // the server's `offboarded_reason` — INV-10, the row stays and the status changes —
    // and offers no second offboarding of an account already deactivated in March.
    expect(
      within(row).queryAllByRole('button', { name: /إنهاء الخدمة/ }),
      'a deactivated account is still offered an offboarding action',
    ).toHaveLength(0)
    expect(row.textContent).toContain('مغادرة الموظف لشركة العميل')
  })
})

// ── the delegations tab: real rows, no verbs until phase 6 ──────────────────

describe('the delegations tab', () => {
  it('reads GET /api/delegations and states the count the server computed', async () => {
    serveSeededState()
    mount()
    await waitFor(() => rowFor('رشا المومني'))

    openTab(/التفويضات/)

    await waitFor(() =>
      expect(
        callsTo('GET', /^\/api\/delegations(\?|$)/).length,
        'the delegations tab never asked for GET /api/delegations',
      ).toBeGreaterThan(0),
    )

    const row = await waitFor(() => rowFor('أحمد الرياحي'))
    // Both display names are on the row because "U-114 → U-131" is not a sentence anyone
    // can check, and the person checking is looking for a name he recognises.
    expect(row.textContent).toContain('فادي النسور')
    expect(row.textContent).toContain('إجازة سنوية')
    // The range is INCLUSIVE at both ends (`delegation_range`), unlike every half-open
    // validity in this system: it is a span of working days a human typed.
    expect(row.textContent).toContain('28/08/2026')
    expect(row.textContent).toContain('10/09/2026')
    // `scope_ref` arrives as an id and nothing on the row names it — that is the phase-6
    // gap. Showing the reference is still better than showing nothing: a delegation whose
    // scope is invisible is one nobody can audit.
    expect(row.textContent).toContain(SCOPE_JPMC)

    expect(pageText(), 'the delegations list states no row count').toMatch(
      /(محسوب عن|الإجمالي عن) 3/,
    )
  })

  it('keeps a revoked delegation listed, with the reason it was revoked', async () => {
    serveSeededState()
    mount()
    await waitFor(() => rowFor('رشا المومني'))
    openTab(/التفويضات/)

    const row = await waitFor(() => rowFor('سامي العبادي'))
    // Archival, never deletion: a delegation that was used and then deleted is an
    // approval nobody can account for. The row stays and `revoked_reason` is on it.
    expect(row.textContent).toContain('عاد المفوِّض من الإجازة مبكراً')
  })

  it('offers the phase-6 actions (superseded 19 Sep 2026 by P6-T13)', async () => {
    serveSeededState()
    mount()
    await waitFor(() => rowFor('رشا المومني'))
    openTab(/التفويضات/)
    await waitFor(() => rowFor('أحمد الرياحي'))

    // Phase 1 pinned this tab READ-ONLY with a «phase 6» callout, because nothing consulted
    // a delegation then (spec §8's deviation row). Phase 6 put the delegation on the
    // approval action (PD-466) and wired create / end-early here (a18-delegations.spec.tsx
    // holds the behaviour); the phase-1 promise is kept by the same tab now offering what
    // the engine honours (its callout now says the delegation IS honoured).
    expect(
      screen.queryAllByRole('button', { name: /تفويض جديد|إنشاء التفويض/ }).length,
      'the delegations tab offers to create a delegation the engine honours',
    ).toBeGreaterThan(0)

    // Opening the tab reads; it does not write on its own.
    expect(callsTo('POST', /\/api\/delegations/), 'the delegations tab wrote to the API on open').toHaveLength(
      0,
    )
    expect(callsTo('PUT', /\/api\/delegations/)).toHaveLength(0)
  })
})
