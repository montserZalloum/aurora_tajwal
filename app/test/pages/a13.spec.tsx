import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FieldVisibility, FieldVisibilityRow, RoleRow, UserListTotals, UserRow } from '@tajwal/contracts'
import A13Users from '../../src/pages/admin/A13Users'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'
import { EMPLOYEES } from '@tajwal/seed-data'
import type { SiteRow } from '../../src/api/org'

/**
 * A-13 «المستخدمون والأدوار والصلاحيات» against the real API (spec §5).
 *
 * Automates gate.md §3 check 10 — *"grant a dated role to a user with a reason; set
 * `person.national_id` to hidden for site supervisors → E-2 as the supervisor no
 * longer shows the key at all; try to edit your own roles → blocked"* — as far as
 * this screen can carry it. The E-2 half of that sentence belongs to `e02.spec.tsx`
 * and to `gates/p1/scoped-external-rep.spec.ts`; what is left for a human at the gate
 * is confirming the two screens agree against a running server, not discovering
 * whether A-13 records the change at all.
 *
 * The screen is approved UI (PD-6): it is wired in place, never rewritten. Today it
 * reads the module-level `USERS`, `ROLES`, `DEFAULT_MATRIX`, `DEFAULT_FIELD_VIS` and
 * `SAMPLE_EMP` constants in `A13Users.tsx` — a users table with an invented «الموقع»
 * column, a permission grid of booleans, a field grid of CHECKBOXES, and a masked
 * preview built over a real employee's real national id — so every assertion below
 * fails. That is the point.
 *
 * Written red for P1-T14's test half; made green by P1-T14 (`app/src/api/users.ts` +
 * `A13Users.tsx`).
 *
 * ## Everything this screen does is sensitive
 *
 * §5.8 and `users.admin.service.ts`: role grants, scope grants, deactivation and
 * field-visibility changes each carry a `reason` and each is refused without one —
 * 422 `ReasonRequired` from `requireReason()` (min 3 characters after trimming), the
 * audit event written in the same transaction as the change. The reason prompt and
 * the refusal are therefore asserted on every mutation here, not on a representative
 * one, because "mandatory" that holds for three of four actions is not mandatory.
 *
 * ## Four choices worth stating once
 *
 *   `fetch` is stubbed with `vi.stubGlobal`, not msw. tasks.md suggests msw; msw is
 *   not installed and `app/test/api-client.spec.ts`, `auth-boundary.spec.tsx` and the
 *   five landed p0 page specs already share a working fetch-stub pattern. One
 *   convention beats two.
 *
 *   Every mocked payload is the shape the server really sends, copied from the landed
 *   code rather than invented: `UserRow`, `RoleRow` and `FieldVisibilityRow` are
 *   IMPORTED from `@tajwal/contracts` so a fixture that drifts from the schema stops
 *   compiling, and the values in them come from `loadUserRows()`
 *   (kernel/iam/external.service.ts), `PgUserAdminService.fieldVisibility()` and the
 *   seeded matrix in `api/test/authz/matrix.ts`. A spec that passes against a shape
 *   the server never sends has proved nothing.
 *
 *   TWO GAPS ON THE API SIDE ARE ASSERTED AS THOUGH THEY WERE CLOSED, because closing
 *   them is part of this task and a screen cannot be wired around them:
 *
 *     `GET /users` is still served by phase 0's `UserController`, whose SELECT carries
 *     no `roles`, no `scopes` and no `is_self`. All three are on `userRowSchema` — the
 *     contracts package calls it "a row of `GET /users` (A-13)" — and
 *     `UserAdminService.list(query, viewerId)` produces exactly it. Dated grants and
 *     the read-only own row are unimplementable without them.
 *
 *     `GET /roles` is registered on no controller: `RoleFieldVisibilityController`
 *     serves only `{id}/field-visibility`. `roleRowSchema` is landed, spec §5 names
 *     `useRoles()`, and `user_count` exists on that row precisely so A-13 can show a
 *     role nobody holds. The matrix and fields tabs need the list of roles to exist.
 *
 *   The role/permission grid on the middle tab has NO endpoint in phase 1 — neither
 *   read nor write. `role_permission` is seeded from `api/test/authz/matrix.ts` and
 *   every role is `is_system`, so a permission a user ticks here would be reverted by
 *   the next `pnpm db:seed`. The last describe holds that tab to what it can honestly
 *   be: a readable reference, not an editor.
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const A13 = screenDef('A-13')

// ── the fixture: the seeded staff directory, as GET /api/users answers it ────
//
// The people are `packages/seed-data`'s `USERS` as `api/db/seed/accounts.ts` loads
// them: `login` is the sheet's own account code (U-121), `display_name` is the Arabic
// name, and the role each account holds is one of the ten seeded `role` rows — whose
// Arabic names come from `access-control.ts`'s `ROLE_NAME_AR` and are NOT the free-text
// job titles the prototype's `USERS[].role` carries. «مشرف الموقع» is a role in this
// system; «مشرف موقع» is a string in a spreadsheet.

const ADMIN = '01USER0000000000000000152' // عبدالله الطراونة — super_admin, and the viewer
const HR = '01USER0000000000000000133' // ريم الشوابكة
const SUPERVISOR = '01USER0000000000000000121' // سامي العبادي — the man gate.md §3.2 logs in as
const CLERK = '01USER0000000000000000160' // هبة القضاة — suspended
const REP = '01USER0000000000000000171' // م. زياد حدادين — the one external account
const NEWCOMER = '01USER0000000000000000181' // the invitation this file sends

const ROLE_SUPER_ADMIN = '01ROLE00000000000SUPERADMIN'
const ROLE_HR = '01ROLE000000000000000000HR'
const ROLE_SITE_SUPERVISOR = '01ROLE000000SITESUPERVISOR'
const ROLE_DEPARTMENT_HEAD = '01ROLE0000DEPARTMENTHEAD01'
const ROLE_DATA_ENTRY = '01ROLE0000000000DATAENTRY1'
const ROLE_EXTERNAL_REP = '01ROLE00000EXTERNALCLIENT1'

/**
 * `GET /roles` — `roleRowSchema`. `name_en` is null because the seed inserts only
 * `(id, code, name_ar, realm, is_system)`; `is_system` is true for all ten because
 * they come from the authorisation matrix, which is also why nothing on this screen
 * may edit their permissions. `user_count` is the server's count of live holders.
 */
const ROLE_ROWS: RoleRow[] = [
  {
    id: ROLE_SUPER_ADMIN, code: 'super_admin', name_ar: 'مدير النظام', name_en: null,
    realm: 'staff', is_system: true, description: null, user_count: 1,
  },
  {
    id: ROLE_HR, code: 'hr', name_ar: 'الموارد البشرية', name_en: null,
    realm: 'staff', is_system: true, description: null, user_count: 1,
  },
  {
    id: ROLE_SITE_SUPERVISOR, code: 'site_supervisor', name_ar: 'مشرف الموقع', name_en: null,
    realm: 'staff', is_system: true, description: null, user_count: 1,
  },
  {
    id: ROLE_DEPARTMENT_HEAD, code: 'department_head', name_ar: 'رئيس القسم', name_en: null,
    realm: 'staff', is_system: true, description: null, user_count: 0,
  },
  {
    id: ROLE_DATA_ENTRY, code: 'data_entry', name_ar: 'مدخل بيانات', name_en: null,
    realm: 'staff', is_system: true, description: null, user_count: 1,
  },
  {
    id: ROLE_EXTERNAL_REP, code: 'external_client_rep', name_ar: 'ممثل العميل', name_en: null,
    realm: 'external', is_system: true, description: null, user_count: 1,
  },
]

/**
 * The viewer's own account, and the row the server marks `is_self`.
 *
 * `is_self` is the SERVER's word, not a comparison the browser makes: `userRowSchema`
 * says so in as many words, because a UI that works it out from `/auth/me` either
 * hides a row an admin may edit or offers him a form the API will refuse with 409.
 */
const adminSelf: UserRow = {
  id: ADMIN,
  realm: 'staff',
  login: 'U-152',
  display_name: 'عبدالله الطراونة',
  status: 'active',
  legal_entity_id: 'TAJWAL',
  person_id: null,
  client_id: null,
  last_login_at: '2026-08-26T10:05:00+03:00',
  created_at: '2026-01-01T08:00:00+03:00',
  is_self: true,
  roles: [
    {
      role_id: ROLE_SUPER_ADMIN, code: 'super_admin', name_ar: 'مدير النظام',
      valid_from: '2026-01-01', valid_to: null, withdrawn_at: null,
    },
  ],
  scopes: [],
}

const hrReem: UserRow = {
  id: HR,
  realm: 'staff',
  login: 'U-133',
  display_name: 'ريم الشوابكة',
  status: 'active',
  legal_entity_id: 'TAJWAL',
  person_id: null,
  client_id: null,
  last_login_at: '2026-08-25T16:20:00+03:00',
  created_at: '2026-01-01T08:00:00+03:00',
  is_self: false,
  roles: [
    { role_id: ROLE_HR, code: 'hr', name_ar: 'الموارد البشرية', valid_from: '2026-01-01', valid_to: null, withdrawn_at: null },
  ],
  scopes: [],
}

/**
 * سامي العبادي — one live grant and one that ENDED.
 *
 * The second grant is the whole of PD-46 in one row: he covered رئيس القسم for four
 * months and the cover ended on 30/06/2026. `loadUserRows()` does not filter the
 * grants it returns, and there is no DELETE grant on `user_role` (INV-10, migration
 * 0002) — a withdrawn grant is a period that CLOSED, not a row that vanished, and the
 * question "who could approve this in May" has to stay answerable in September.
 */
const supervisorSami: UserRow = {
  id: SUPERVISOR,
  realm: 'staff',
  login: 'U-121',
  display_name: 'سامي العبادي',
  status: 'active',
  legal_entity_id: 'TAJWAL',
  person_id: null,
  client_id: null,
  last_login_at: '2026-08-26T06:55:00+03:00',
  created_at: '2026-01-01T08:00:00+03:00',
  is_self: false,
  roles: [
    {
      role_id: ROLE_SITE_SUPERVISOR, code: 'site_supervisor', name_ar: 'مشرف الموقع',
      valid_from: '2026-01-01', valid_to: null, withdrawn_at: null,
    },
    {
      role_id: ROLE_DEPARTMENT_HEAD, code: 'department_head', name_ar: 'رئيس القسم',
      valid_from: '2026-03-01', valid_to: '2026-06-30', withdrawn_at: null,
    },
  ],
  // A data scope answers WHICH ROWS, and it is dated exactly like a role grant: the
  // supervisor who covers a second site for one month gets an end date, not a promise
  // that somebody will remember to take it back.
  scopes: [{ scope_kind: 'site', scope_ref: 'CEM', scope_label: 'سمنترا', valid_from: '2026-01-01', valid_to: null, withdrawn_at: null }],
}

const clerkHeba: UserRow = {
  id: CLERK,
  realm: 'staff',
  login: 'U-160',
  display_name: 'هبة القضاة',
  status: 'suspended',
  legal_entity_id: 'TAJWAL',
  person_id: null,
  client_id: null,
  last_login_at: '2026-08-18T14:47:00+03:00',
  created_at: '2026-01-01T08:00:00+03:00',
  is_self: false,
  roles: [
    {
      role_id: ROLE_DATA_ENTRY, code: 'data_entry', name_ar: 'مدخل بيانات',
      valid_from: '2026-01-01', valid_to: null, withdrawn_at: null,
    },
  ],
  scopes: [{ scope_kind: 'site', scope_ref: 'GLD', valid_from: '2026-01-01', valid_to: null, withdrawn_at: null }],
}

/** The one external account: `realm = external` REQUIRES a `client_id` (spec §2.5). */
const repZiad: UserRow = {
  id: REP,
  realm: 'external',
  login: 'U-171',
  display_name: 'م. زياد حدادين',
  status: 'active',
  legal_entity_id: 'TAJWAL',
  person_id: null,
  client_id: 'CL-02',
  last_login_at: '2026-08-26T08:02:00+03:00',
  created_at: '2026-01-01T08:00:00+03:00',
  is_self: false,
  roles: [
    {
      role_id: ROLE_EXTERNAL_REP, code: 'external_client_rep', name_ar: 'ممثل العميل',
      valid_from: '2026-01-01', valid_to: null, withdrawn_at: null,
    },
  ],
  scopes: [{ scope_kind: 'client', scope_ref: 'CL-02', valid_from: '2026-01-01', valid_to: null, withdrawn_at: null }],
}

const DIRECTORY: UserRow[] = [adminSelf, hrReem, supervisorSami, clerkHeba, repZiad]

/** `GET /sites` — the «مرجع الصف» picker's catalogue for the `site` scope kind
 *  (GrantsEditor.tsx's `scopeRefOptions`), so the "setting a data scope" test below
 *  can pick a real row through the UI instead of leaving «مرجع الصف» empty. */
const SITE_GLD = '01SITE0000000000000000GLD'
const siteGolden: SiteRow = {
  id: SITE_GLD,
  legal_entity_id: 'TAJWAL',
  client_id: 'CL-02',
  code: 'GLD',
  name_ar: 'الموقع الذهبي',
  name_en: 'Golden Site',
  geo_label: null,
  geo_lat: null,
  geo_lng: null,
  timezone: 'Asia/Amman',
  profile_id: null,
  tone: null,
  archived_at: null,
  created_by: 'seed',
  created_at: '2026-01-01T00:00:00.000Z',
}

/** The account `POST /users/invite` creates: `status = 'invited'`, no password yet. */
const invitedNewcomer: UserRow = {
  id: NEWCOMER,
  realm: 'staff',
  login: 'U-181',
  display_name: 'لمى الحوراني',
  status: 'invited',
  legal_entity_id: 'TAJWAL',
  person_id: null,
  client_id: null,
  last_login_at: null,
  created_at: '2026-09-01T09:00:00+03:00',
  is_self: false,
  roles: [
    {
      role_id: ROLE_DEPARTMENT_HEAD, code: 'department_head', name_ar: 'رئيس القسم',
      valid_from: '2026-09-01', valid_to: null, withdrawn_at: null,
    },
  ],
  scopes: [],
}

/**
 * The list envelope every list endpoint returns (CONVENTIONS §4). The user totals are
 * over the filtered set, while `total_row_count` is a promise about
 * the WHOLE filtered set, not about the page that came back: `GET /users` is paged
 * (`pageOf()` in phase 0's `UserController`, and `gates/p0/pagination-row-count.spec.ts`
 * exists because of it).
 */
const userTotals = (rows: UserRow[]): UserListTotals => ({
  active_count: rows.filter((row) => row.status === 'active').length,
  suspended_count: rows.filter((row) => row.status === 'suspended').length,
  external_count: rows.filter((row) => row.realm === 'external').length,
})

const usersList = (rows: UserRow[], total = rows.length, totals = userTotals(rows)) => ({
  rows,
  total_row_count: total,
  totals,
})

const listOf = <T,>(rows: T[]) => ({ rows, total_row_count: rows.length, totals: {} })

/**
 * `GET /roles/{id}/field-visibility` for `site_supervisor`, copied cell by cell from
 * `FIELD_GRID` in `api/test/authz/matrix.ts` and ordered as the SQL orders it
 * (`ORDER BY entity, field`). Nine rows, one per sensitive column: `project()` fails
 * OPEN (PD-25), so a column with no row is a column everybody can read, and the matrix
 * is generated against real columns precisely so a missing one is visible.
 *
 * Note what is NOT here: a `visible` cell. A site supervisor sees no sensitive column
 * of a person in full, which is why gate.md §3.10's move — national_id from `masked`
 * to `hidden` — is a change in KIND and not a change in degree (PD-26).
 */
const SUPERVISOR_MATRIX: FieldVisibilityRow[] = [
  { entity: 'employment_contract', field: 'billing_rate', visibility: 'hidden' },
  { entity: 'employment_contract', field: 'pay_rate', visibility: 'hidden' },
  { entity: 'payment_instruction', field: 'channel_data', visibility: 'hidden' },
  { entity: 'person', field: 'birth_date', visibility: 'masked' },
  { entity: 'person', field: 'national_id', visibility: 'masked' },
  { entity: 'person', field: 'passport_no', visibility: 'masked' },
  { entity: 'person', field: 'ss_registered_wage', visibility: 'masked' },
  { entity: 'person_disbursement_profile', field: 'iban', visibility: 'hidden' },
  { entity: 'person_disbursement_profile', field: 'wallet_phone', visibility: 'hidden' },
]

/**
 * `data_entry`'s matrix, and the reason it is in this file: it is the seeded role that
 * carries all THREE values at once — `national_id` visible (a clerk types it in),
 * `ss_registered_wage` masked, `pay_rate` hidden. A grid that can render this role can
 * render every other; a grid of checkboxes cannot render this role at all.
 */
const DATA_ENTRY_MATRIX: FieldVisibilityRow[] = [
  { entity: 'employment_contract', field: 'billing_rate', visibility: 'hidden' },
  { entity: 'employment_contract', field: 'pay_rate', visibility: 'hidden' },
  { entity: 'payment_instruction', field: 'channel_data', visibility: 'hidden' },
  { entity: 'person', field: 'birth_date', visibility: 'visible' },
  { entity: 'person', field: 'national_id', visibility: 'visible' },
  { entity: 'person', field: 'passport_no', visibility: 'visible' },
  { entity: 'person', field: 'ss_registered_wage', visibility: 'masked' },
  { entity: 'person_disbursement_profile', field: 'iban', visibility: 'hidden' },
  { entity: 'person_disbursement_profile', field: 'wallet_phone', visibility: 'hidden' },
]

/** `GET /auth/me` — the shell's bootstrap (`MeResponse`, kernel/iam/index.ts). */
const ME = {
  user: { id: ADMIN, login: 'U-152', display_name: 'عبدالله الطراونة' },
  realm: 'staff',
  roles: ['super_admin'],
  permissions: [
    'iam.user_account.read',
    'iam.users.read',
    'iam.users.invite',
    'iam.users.deactivate',
    'iam.users.grant_role',
    'iam.users.set_scope',
    'iam.role.set_field_visibility',
  ],
  scopes: [],
  field_visibility: {},
}

/** `SelfGrant`, envelope and Arabic message verbatim from `users.admin.service.ts`. */
const SELF_GRANT = {
  code: 'SelfGrant',
  message_ar: 'لا يجوز للمستخدم تعديل صلاحيات حسابه بنفسه',
  message_en: 'a user may not change their own roles',
  details: { field: 'roles' },
  trace_id: '01TRACE0000000000000000101',
}

/** `ReasonRequired`, verbatim from `external.service.ts` — 422, PD-44. */
const REASON_REQUIRED = {
  code: 'ReasonRequired',
  message_ar: 'السبب مطلوب لإجراء حساس: iam.role.set_field_visibility',
  message_en:
    'reason is required for the sensitive action iam.role.set_field_visibility — nothing was recorded',
  details: { action: 'iam.role.set_field_visibility' },
  trace_id: '01TRACE0000000000000000102',
}

// ── the fetch stub ──────────────────────────────────────────────────────────

type Recorded = {
  method: string
  url: string
  path: string
  query: URLSearchParams
  body: Record<string, unknown> | undefined
  headers: Headers
}

type Reply = { status?: number; body: unknown }
type Route = {
  method: string
  path: RegExp
  reply: Reply | ((match: RegExpExecArray, request: Recorded) => Reply)
}

let routes: Route[] = []
let calls: Recorded[] = []

/** Later registrations win, so a test can override a baseline without unstubbing. */
function serve(method: string, path: RegExp, reply: Route['reply']) {
  routes.unshift({ method, path, reply })
}

beforeEach(() => {
  routes = []
  calls = []
  vi.stubGlobal(
    'fetch',
    vi.fn((input: unknown, init: RequestInit = {}) => {
      const url = String(input)
      const parsed = new URL(url, 'http://tajwal.test')
      const recorded: Recorded = {
        method: (init.method ?? 'GET').toUpperCase(),
        url,
        path: parsed.pathname,
        query: parsed.searchParams,
        body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
        headers: new Headers(init.headers as HeadersInit | undefined),
      }
      calls.push(recorded)

      for (const route of routes) {
        const match = route.path.exec(recorded.path)
        if (!match || route.method !== recorded.method) continue
        const { status = 200, body } =
          typeof route.reply === 'function' ? route.reply(match, recorded) : route.reply
        // A response FACTORY, not a shared response: a body stream can be consumed
        // once, and a real `fetch` hands back a fresh object per call
        // (`app/test/api-client.spec.ts`). Two components reading the same query must
        // not make the second one look broken.
        return Promise.resolve(
          new Response(JSON.stringify(body), {
            status,
            headers: { 'content-type': 'application/json' },
          }),
        )
      }

      // Nothing in this file answers that request. Returned as an envelope rather than
      // thrown, so it surfaces as an unhandled route in the message instead of being
      // flattened into the client's generic NetworkError.
      return Promise.resolve(
        new Response(
          JSON.stringify({
            code: 'NoRouteInSpec',
            message_ar: 'لا يوجد ردّ معرّف لهذا الطلب في هذا الاختبار',
            message_en: `a13.spec.tsx has no route for ${recorded.method} ${url}`,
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

const USERS_PATH = /^\/api\/users$/
const ROLES_PATH = /^\/api\/roles$/
const FIELD_VIS_PATH = /^\/api\/roles\/([^/]+)\/field-visibility$/

/** The seeded starting state: the directory, the role catalogue, both matrices. */
function serveDirectory(total = 47) {
  serve('GET', /^\/api\/auth\/me$/, { body: ME })
  serve('GET', USERS_PATH, { body: usersList(DIRECTORY, total) })
  serve('GET', ROLES_PATH, { body: listOf(ROLE_ROWS) })
  serve('GET', FIELD_VIS_PATH, (match) => ({
    body: listOf(match[1] === ROLE_DATA_ENTRY ? DATA_ENTRY_MATRIX : SUPERVISOR_MATRIX),
  }))
}

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[A13.path]}>
        <A13Users screen={A13} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

function callsTo(method: string, pattern: RegExp) {
  return calls.filter((call) => call.method === method && pattern.test(call.path))
}

/** Every non-GET request, whatever it was aimed at — "the screen sent nothing" needs this. */
function writes() {
  return calls.filter((call) => call.method !== 'GET')
}

// ── locating things on the page ─────────────────────────────────────────────

/**
 * The users tab's row for a display name. `display_name` is what a directory can show
 * (`userRowSchema`: "the only name a users list can show"), and it is what an admin
 * scans for — nobody looks up a colleague by ULID.
 */
function userRow(name: string): HTMLElement {
  const row = screen
    .getAllByRole('row')
    .find((candidate) => (candidate.textContent ?? '').includes(name))
  if (!row) {
    throw new Error(
      `A-13 shows no row for «${name}» — the users tab is not reading GET /api/users`,
    )
  }
  return row
}

/** Switch tabs. The approved layout puts them in a `Tabs` strip of plain buttons. */
function openTab(label: RegExp) {
  const [tab] = screen.queryAllByRole('button', { name: label })
  if (tab) fireEvent.click(tab)
}

/**
 * One row of the field-visibility grid, found by the column it governs.
 *
 * `entity` and `field` are `code` on the wire (`fieldVisibilityRowSchema`) and the PUT
 * payload is keyed on them, so the grid has to carry them — «الأجر» cannot tell
 * `person.ss_registered_wage` from `employment_contract.pay_rate`, and those two rows
 * have different answers for six of the ten roles. Either rendering is accepted here:
 * the dotted key as one string, or the entity and the field in their own cells.
 */
function fieldRow(entity: string, field: string): HTMLElement {
  const key = `${entity}.${field}`
  const row = screen.getAllByRole('row').find((candidate) => {
    const text = candidate.textContent ?? ''
    return text.includes(key) || (text.includes(entity) && text.includes(field))
  })
  if (!row) {
    throw new Error(
      `A-13 shows no row for ${key} — the fields tab is not reading ` +
        'GET /api/roles/{id}/field-visibility, or it is not naming the column it governs',
    )
  }
  return row
}

/**
 * Which of the three visibilities a row is currently showing, read off whatever
 * three-valued control the grid uses — a select, a radio group, or a pressed segment.
 * An empty string means the row carries NO three-valued control, which is the state
 * the prototype is in: a checkbox has two positions and `masked` and `hidden` both
 * land on the unticked one.
 */
function visibilityShown(entity: string, field: string): string {
  const row = fieldRow(entity, field)
  const [select] = within(row).queryAllByRole('combobox')
  if (select) return (select as HTMLSelectElement).value
  const radio = within(row)
    .queryAllByRole('radio')
    .find((candidate) => (candidate as HTMLInputElement).checked)
  if (radio) return (radio as HTMLInputElement).value
  const pressed = within(row)
    .queryAllByRole('button')
    .find((candidate) => candidate.getAttribute('aria-pressed') === 'true')
  if (pressed) return pressed.textContent?.trim() ?? ''
  return ''
}

/** The Arabic each visibility is offered as, for a control that labels rather than values. */
const VISIBILITY_LABEL: Record<FieldVisibility, RegExp> = {
  visible: /ظاهر|مرئي|كامل/,
  masked: /مقنّع|مقنع|مخفي جزئ|•••/,
  hidden: /مخفي|محجوب|غير ظاهر/,
}

/**
 * Set one column's visibility for the selected role. Accepts a control whose option
 * VALUES are the API's own words (`hidden`) or one that labels them in Arabic; the
 * tests below assert what reaches the server, not which of the two it was.
 */
function setVisibility(entity: string, field: string, value: FieldVisibility) {
  const row = fieldRow(entity, field)
  const [select] = within(row).queryAllByRole('combobox')
  if (select) {
    const options = Array.from((select as HTMLSelectElement).options)
    const option =
      options.find((candidate) => candidate.value === value) ??
      options.find((candidate) => VISIBILITY_LABEL[value].test(candidate.textContent ?? ''))
    if (option) fireEvent.change(select, { target: { value: option.value } })
    return
  }
  const [radio] = within(row).queryAllByRole('radio', { name: VISIBILITY_LABEL[value] })
  if (radio) {
    fireEvent.click(radio)
    return
  }
  const [button] = within(row).queryAllByRole('button', { name: VISIBILITY_LABEL[value] })
  if (button) fireEvent.click(button)
}

// ── driving the forms ───────────────────────────────────────────────────────
//
// Fields are reached by their ACCESSIBLE NAME — `aria-label`, as `A16Tags.tsx` (the
// one wired screen with forms) already does — and not by placeholder or DOM position.
// A form whose inputs cannot be found by name cannot be filled by a screen reader
// either, and every helper here is deliberately forgiving about WHICH affordance it
// finds, so that the assertions are about what reaches the server.

/** Type into the first field whose accessible name matches. */
function typeInto(label: RegExp, value: string) {
  const [field] = screen.queryAllByLabelText(label)
  if (field) fireEvent.change(field, { target: { value } })
}

/**
 * The reason a sensitive action needs (PD-44, §5.8). `reasonText` is min 3 after
 * trimming, so an empty string does not satisfy the schema either — sending one to
 * get past a required field would put a blank line in the audit trail where the answer
 * to "why does this man hold this role" is supposed to be.
 */
function typeReason(text: string) {
  const [labelled] = screen.queryAllByLabelText(/سبب/)
  const field = labelled ?? screen.queryAllByRole('textbox').at(-1)
  if (field) fireEvent.change(field, { target: { value: text } })
}

/**
 * Fill the dated period of a grant. `<input type="date">` is exposed with no ARIA role
 * in jsdom, so it is queried structurally — the ONE place in this file that reaches
 * past behaviour, because the alternative is not asserting that a grant is dated at
 * all, and a role grant that is not dated is the boolean this phase exists to replace.
 */
function typePeriod(from: string, to: string | null) {
  const dates = Array.from(document.querySelectorAll<HTMLInputElement>('input[type="date"]'))
  if (dates[0]) fireEvent.change(dates[0], { target: { value: from } })
  if (to !== null && dates[1]) fireEvent.change(dates[1], { target: { value: to } })
}

/** Choose an option (a role, a scope kind) by the id the API wants, or by its label. */
function chooseOption(value: string, label: RegExp) {
  for (const select of Array.from(document.querySelectorAll<HTMLSelectElement>('select'))) {
    const options = Array.from(select.options)
    const option =
      options.find((candidate) => candidate.value === value) ??
      options.find((candidate) => label.test(candidate.textContent ?? ''))
    if (!option) continue
    fireEvent.change(select, { target: { value: option.value } })
    return
  }
  // A searchable select (`SearchSelect`): focus the combobox, let the list open, and
  // click the option whose text matches — the way an admin reaches it.
  for (const combobox of Array.from(document.querySelectorAll<HTMLInputElement>('input[role="combobox"]'))) {
    fireEvent.focus(combobox)
    const option = screen.queryAllByRole('option').find((candidate) => label.test(candidate.textContent ?? ''))
    if (!option) {
      fireEvent.blur(combobox)
      continue
    }
    fireEvent.click(option)
    return
  }
}

/** Click the first button whose name matches; returns it so a test can read `disabled`. */
function click(name: RegExp): HTMLButtonElement | undefined {
  const [button] = screen.queryAllByRole('button', { name })
  if (button) fireEvent.click(button)
  return button as HTMLButtonElement | undefined
}

/**
 * Open the dated-grant editor for one account. The prototype has no such control —
 * granting a role is what P1-T14 ADDS to the users tab — so either an action inside
 * the row or a click on the row itself opening a drawer is accepted.
 */
function openGrants(name: string) {
  const row = userRow(name)
  const [control] = within(row).queryAllByRole('button', { name: /دور|أدوار|صلاحي|نطاق/ })
  if (control) fireEvent.click(control)
  else fireEvent.click(row)
}

// ── the users tab (spec §5, INV-9) ──────────────────────────────────────────

describe('the users tab reads GET /api/users', () => {
  it('asks the server with the filters and shared page parameters it accepts', async () => {
    serveDirectory()
    mount()

    await waitFor(() =>
      expect(
        callsTo('GET', USERS_PATH).length,
        'A-13 never asked for GET /api/users — it is still reading the module-level USERS',
      ).toBeGreaterThan(0),
    )

    expect(callsTo('GET', USERS_PATH)[0]?.url).toBe('/api/users?page=1&limit=50')
    // The server owns both search and pagination. A strict query schema still matters:
    // every key here is deliberate, rather than an accidental client-side filter.
    for (const request of callsTo('GET', USERS_PATH)) {
      for (const key of Array.from(request.query.keys())) {
        expect(
          ['realm', 'status', 'q', 'page', 'limit'],
          `GET /api/users was sent an undeclared key «${key}»`,
        ).toContain(key)
      }
    }
  })

  it('renders each account as the server describes it — name, login, and the role it holds', async () => {
    serveDirectory()
    mount()

    const row = await waitFor(() => userRow('سامي العبادي'))
    // The login is the account, and it is a Latin code: DS-11/51 keeps it monospace
    // and LTR inside the Arabic page.
    expect(within(row).getByText('U-121')).toBeTruthy()
    // «مشرف الموقع» is the seeded role's `name_ar` (access-control.ts). The prototype
    // renders «مشرف موقع» — a free-text job title out of a spreadsheet that no role,
    // no permission and no scope in this system is keyed on.
    expect(
      within(row).getAllByText(/مشرف الموقع/).length,
      'the row shows a job title from the fixture rather than the role the server granted',
    ).toBeGreaterThan(0)
  })

  it('states the row count the server computed, not the number of rows drawn', async () => {
    serveDirectory(47)
    mount()
    await waitFor(() => userRow('سامي العبادي'))

    // INV-9. Five accounts are in front of the reader and the server says the filtered
    // directory holds forty-seven. Both count phrasings in the design system —
    // `RowCount`'s «محسوب عن N …» and `DataTable`'s footer «الإجمالي عن N …» — are
    // primitives this task may not edit, so one of them must be fed the server's
    // number. A footer that counts the array it was handed tells an admin that the
    // other forty-two accounts do not exist.
    const text = (document.body.textContent ?? '').replace(/\s+/g, ' ')
    expect(
      text,
      "the directory states a count that is not the server's total_row_count",
    ).toMatch(/(محسوب عن|الإجمالي عن)\s*47/)
  })

  it('shows the four statuses the API can send, and never renders an invitation as active', async () => {
    // `USER_STATUSES` is the CHECK in 0005_iam.sql: invited · active · suspended ·
    // deactivated. The prototype knows two, نشط and موقوف, so everything that is not
    // suspended reads as active — including an invitation nobody has accepted and an
    // account somebody deactivated with a reason.
    serveDirectory()
    serve('GET', USERS_PATH, {
      body: usersList([
        adminSelf,
        invitedNewcomer,
        clerkHeba,
        { ...repZiad, status: 'deactivated' },
      ]),
    })
    mount()

    const invited = await waitFor(() => userRow('لمى الحوراني'))
    for (const status of ['invited', 'active', 'suspended', 'deactivated']) {
      expect(
        screen.queryAllByText(new RegExp(`^\\s*${status}\\s*$`)),
        `«${status}» is being shown to the user instead of its Arabic label`,
      ).toHaveLength(0)
    }
    expect(
      within(invited).queryAllByText('نشط'),
      'an account that has not accepted its invitation is being listed as active',
    ).toHaveLength(0)
    expect(invited.textContent ?? '').toMatch(/مدعو|دعوة|بانتظار/)
    // Deactivated and suspended are different answers — one is archival and permanent
    // (INV-10), the other is the re-verification clock lapsing and is reversible.
    expect(userRow('م. زياد حدادين').textContent ?? '').not.toBe(
      userRow('هبة القضاة').textContent ?? '',
    )
  })

  it('has no trace of the prototype fixture left in it', async () => {
    serveDirectory()
    mount()
    await waitFor(() => userRow('سامي العبادي'))

    // CONVENTIONS §6 is explicit that a wired screen DELETES its fake-data fallback
    // rather than commenting it out, and these four literals are why. `user_account`
    // has no site column and no free-text scope: «الإدارة المركزية» and «اعتماد كشوف
    // JPMC» are prose invented for a demo, and an admin reading them believes somebody
    // decided them. أحمد الرياحي is an account the server did not return at all.
    expect(
      screen.queryAllByText('الإدارة المركزية'),
      'the users table still shows a «الموقع» column that no account has',
    ).toHaveLength(0)
    expect(screen.queryAllByText('اعتماد كشوف JPMC')).toHaveLength(0)
    expect(screen.queryAllByText('أحمد الرياحي')).toHaveLength(0)
    expect(
      screen.queryAllByText('محاسب فوترة'),
      'a job title from the prototype is being shown where a granted role belongs',
    ).toHaveLength(0)
  })
})

// ── dated grants and scopes (PD-46, spec §2.5) ──────────────────────────────

describe('a role grant is a period, not a tick', () => {
  it('shows the dates a live grant runs over, monospace and LTR', async () => {
    serveDirectory()
    mount()
    await waitFor(() => userRow('سامي العبادي'))
    openGrants('سامي العبادي')

    // `user_role` is `[valid_from, valid_to)` and the point of dating it is that the
    // grant EXPIRES — it is not revoked by somebody remembering to revoke it
    // (0005_iam.sql's opening note). A screen that shows the role and not the period
    // cannot answer "who could approve this in May", which is the question an auditor
    // actually asks.
    const [from] = await waitFor(() => {
      const found = screen.getAllByText('01/01/2026')
      if (found.length === 0) {
        throw new Error('the grant is on screen without the date it took effect')
      }
      return found
    })
    // DS-11 / DS-51: dates stay monospace and LTR-isolated inside the Arabic page.
    expect(from?.closest('.num'), 'the grant date is not rendering through .num').toBeTruthy()
  })

  it('keeps a withdrawn grant on screen as a period that ended', async () => {
    serveDirectory()
    mount()
    await waitFor(() => userRow('سامي العبادي'))
    openGrants('سامي العبادي')

    // PD-46 and INV-10. سامي covered رئيس القسم from March to the end of June; there is
    // no DELETE grant on `user_role`, so the row is still there with its period closed.
    // A UI that lists only live grants shows an account that never held the role — and
    // the June approvals it made are then unexplainable.
    await waitFor(() =>
      expect(
        screen.getAllByText(/رئيس القسم/).length,
        'the withdrawn grant vanished instead of ending — a period that closed is history, not a deletion',
      ).toBeGreaterThan(0),
    )
    expect(
      screen.getAllByText('30/06/2026').length,
      'the withdrawn grant does not say when it ended',
    ).toBeGreaterThan(0)
  })

  it('shows a data scope as the kind and row it is over, not as prose', async () => {
    serveDirectory()
    mount()
    await waitFor(() => userRow('سامي العبادي'))
    openGrants('سامي العبادي')

    // `data_scope` is `(scope_kind, scope_ref)` and it is what the repository layer
    // applies as a mandatory predicate (spec §2.8). The server projects the site name
    // beside the reference, so the table can name the site without exposing its id.
    await waitFor(() =>
      expect(
        screen.getAllByText(/سمنترا/).length,
        'the scope is being described in prose instead of naming the row it is over',
      ).toBeGreaterThan(0),
    )
    expect(screen.queryByText('CEM'), 'the scope id leaked into the human surface').toBeNull()
  })
})

// ── your own row (gate.md §3.10, third clause · 409 SelfGrant) ──────────────

describe('your own row is read-only', () => {
  it('offers no live control on the row the server marked is_self, and says why', async () => {
    serveDirectory()
    mount()

    const own = await waitFor(() => userRow('عبدالله الطراونة'))
    const live = within(own)
      .queryAllByRole('button')
      .filter((button) => !(button as HTMLButtonElement).disabled)
    expect(
      live.map((button) => button.textContent),
      'your own row still offers an action the API answers with 409 SelfGrant',
    ).toHaveLength(0)

    // DS-59: a refusal is readable at a glance, never a message that only appears
    // after somebody tries. «مقفل» is the design system's word for it; naming the
    // account is the other acceptable phrasing.
    expect(
      own.textContent ?? '',
      'nothing on your own row explains why it cannot be edited',
    ).toMatch(/مقفل|حسابك|نفسك|ذاتي/)
  })

  it('sends nothing at all when that row is clicked', async () => {
    serveDirectory()
    mount()

    const own = await waitFor(() => userRow('عبدالله الطراونة'))
    const before = own.textContent ?? ''
    for (const button of within(own).queryAllByRole('button')) fireEvent.click(button)
    fireEvent.click(own)

    // The guardrail lives on the server and it holds regardless. But a control that
    // looks live, opens a form and only then produces a refusal has walked an admin
    // through a decision the system was never going to accept.
    expect(
      writes(),
      'clicking your own row produced a write the API will refuse with 409',
    ).toHaveLength(0)
    // And the row is unchanged. Sending nothing is only half of it: the prototype's
    // `toggleStatus` suspends the account in local state and flashes a confirmation,
    // so the admin locks himself out of his own screen — on paper, in a browser tab,
    // against a server that was never told.
    expect(
      userRow('عبدالله الطراونة').textContent ?? '',
      'your own row changed in the browser without a request — a suspension nobody recorded',
    ).toBe(before)
  })

  it("renders the server's refusal when the 409 is reached anyway", async () => {
    // The server said this row is somebody else's — and refuses the write, because
    // between the page load and the click the admin's session became that account's
    // (a delegation, a re-login, a stale tab). This is the case the UI cannot
    // pre-empt: whatever it knew was true when the page loaded.
    serveDirectory()
    serve('PUT', /^\/api\/users\/[^/]+\/roles$/, { status: 409, body: SELF_GRANT })
    mount()
    await waitFor(() => userRow('سامي العبادي'))

    openGrants('سامي العبادي')
    chooseOption(ROLE_DEPARTMENT_HEAD, /رئيس القسم/)
    typePeriod('2026-09-01', '2026-12-01')
    typeReason('تغطية إجازة رئيس القسم')
    click(/حفظ|تأكيد|منح/)

    await waitFor(() =>
      expect(
        screen.getAllByText(SELF_GRANT.message_ar).length,
        'the 409 came back and the admin was not told what it said',
      ).toBeGreaterThan(0),
    )
    // The refusal replaces nothing: losing the directory means losing the row the
    // admin was working on and the way back to it.
    expect(userRow('سامي العبادي')).toBeTruthy()
  })
})

// ── granting a dated role (gate.md §3.10, first clause) ─────────────────────

describe('granting a dated role', () => {
  function serveGrantAccepted() {
    let granted = false
    serve('GET', USERS_PATH, () => ({
      body: usersList(
        granted
          ? DIRECTORY.map((row) =>
              row.id === SUPERVISOR
                ? {
                    ...row,
                    roles: [
                      ...row.roles,
                      {
                        role_id: ROLE_DEPARTMENT_HEAD,
                        code: 'department_head',
                        name_ar: 'رئيس القسم',
                        valid_from: '2026-09-01',
                        valid_to: '2026-12-01', withdrawn_at: null,
                      },
                    ],
                  }
                : row,
            )
          : DIRECTORY,
        47,
      ),
    }))
    serve('PUT', /^\/api\/users\/[^/]+\/roles$/, () => {
      granted = true
      return { body: supervisorSami }
    })
  }

  it('PUTs the complete dated grant set with a reason and an Idempotency-Key', async () => {
    serveDirectory()
    serveGrantAccepted()
    mount()
    await waitFor(() => userRow('سامي العبادي'))

    openGrants('سامي العبادي')
    chooseOption(ROLE_DEPARTMENT_HEAD, /رئيس القسم/)
    typePeriod('2026-09-01', '2026-12-01')
    typeReason('تغطية إجازة رئيس القسم — بموجب كتاب مدير المشروع')
    click(/حفظ|تأكيد|منح/)

    const [put] = await waitFor(() => {
      const sent = callsTo('PUT', /^\/api\/users\/[^/]+\/roles$/)
      if (sent.length === 0) throw new Error('granting a role sent nothing')
      return sent
    })
    expect(put?.path).toBe(`/api/users/${SUPERVISOR}/roles`)

    const grants = (put?.body?.['grants'] ?? []) as Array<Record<string, unknown>>
    // The PUT is the COMPLETE set, not a delta (`setUserRolesSchema`): a delta API
    // produces an audit event that has to be replayed to be read, and the before/after
    // of "what roles did this man hold" stops meaning anything. So the grant he
    // already has must be in the payload beside the new one.
    expect(
      grants.map((grant) => grant['role_id']),
      'the PUT dropped the grants the account already held — this is a complete set, not a delta',
    ).toEqual(expect.arrayContaining([ROLE_SITE_SUPERVISOR, ROLE_DEPARTMENT_HEAD]))

    const added = grants.find((grant) => grant['role_id'] === ROLE_DEPARTMENT_HEAD)
    // `[valid_from, valid_to)`, `yyyy-MM-dd`, as `validitySchema` and the gist EXCLUDE
    // over `daterange` both read. A grant with no dates is the boolean this phase
    // exists to replace.
    expect(added?.['valid_from'], 'the new grant carries no start date').toBe('2026-09-01')
    expect(added?.['valid_to'], 'the new grant is open-ended — cover with no end date is a permanent grant').toBe(
      '2026-12-01',
    )

    // §5.8: `reason` is mandatory and `reasonText` is min 3 after trimming.
    expect(typeof put?.body?.['reason'], 'the role grant carries no reason').toBe('string')
    expect(String(put?.body?.['reason'] ?? '').trim().length).toBeGreaterThan(2)
    // A double-click on a slow connection must not produce two grants to reconcile.
    expect(put?.headers.get('Idempotency-Key')).toBeTruthy()

    // The list is the source of truth, so the mutation invalidates it rather than
    // splicing its own payload into local state: `user_role_no_overlap` may have
    // refused or adjusted a period the browser thought it was writing.
    await waitFor(() =>
      expect(
        callsTo('GET', USERS_PATH).length,
        'the directory was not re-read after the grant',
      ).toBeGreaterThan(1),
    )
  })

  it('will not send a grant with no reason, and does not pretend it happened', async () => {
    serveDirectory()
    serveGrantAccepted()
    mount()
    await waitFor(() => userRow('سامي العبادي'))

    openGrants('سامي العبادي')
    chooseOption(ROLE_DEPARTMENT_HEAD, /رئيس القسم/)
    typePeriod('2026-09-01', '2026-12-01')

    // The prompt itself is half the rule (PD-44): a sensitive action ASKS. A form that
    // never offers the field cannot be refused for leaving it blank — it just quietly
    // never records why anybody was granted anything.
    expect(
      screen.queryAllByLabelText(/سبب/).length,
      'the grant form offers no reason field at all',
    ).toBeGreaterThan(0)

    click(/حفظ|تأكيد|منح/)

    // Stated on the surface before the attempt (DS-59's principle): a submit that says
    // what is missing, not a 422 toast after the fact. And nothing may report success:
    // the prototype's pattern here is a local `setState` plus a flash message, which is
    // a screen telling an admin that access was granted while the server knows nothing.
    await waitFor(() => expect(callsTo('PUT', /\/roles$/)).toHaveLength(0))
    expect(
      screen.queryAllByText(/تم(ت)? (منح|إسناد|حفظ)/),
      'the screen announced a grant it never sent',
    ).toHaveLength(0)
  })
})

// ── data scopes (spec §2.8, §4's users row) ─────────────────────────────────

describe('setting a data scope', () => {
  it('PUTs the complete dated scope set, keyed on the row it is over', async () => {
    serveDirectory()
    serve('GET', /^\/api\/sites$/, { body: listOf([siteGolden]) })
    serve('PUT', /^\/api\/users\/[^/]+\/scopes$/, { body: supervisorSami })
    mount()
    await waitFor(() => userRow('سامي العبادي'))

    openGrants('سامي العبادي')
    click(/نطاق|صلاحية البيانات|إضافة نطاق/)
    chooseOption('site', /موقع/)
    // «مرجع الصف» is a SearchSelect over `useSites()` (GrantsEditor.tsx's
    // `scopeRefOptions`) — its catalogue arrives async, so the option is queried
    // inside `waitFor` rather than once via `chooseOption`, which would otherwise
    // run before the fetch resolves and silently leave the picker empty (the exact
    // shape of the حفظ-with-nothing-picked bug this test now also guards against).
    await waitFor(() => {
      const combobox = document.querySelector<HTMLInputElement>('input[role="combobox"]')
      if (!combobox) throw new Error('the scope-ref picker did not render')
      fireEvent.focus(combobox)
      const option = screen.queryAllByRole('option').find((candidate) => /الذهبي/.test(candidate.textContent ?? ''))
      if (!option) throw new Error('the Golden site option has not loaded into the picker yet')
      fireEvent.click(option)
    })
    typePeriod('2026-09-01', '2026-09-30')
    typeReason('تغطية موقع الجولدن خلال إجازة المشرف')
    const saveButton = click(/حفظ|تأكيد|إسناد/)
    expect(saveButton?.disabled, 'a fully-filled scope form must be submittable').toBe(false)

    const [put] = await waitFor(() => {
      const sent = callsTo('PUT', /^\/api\/users\/[^/]+\/scopes$/)
      if (sent.length === 0) throw new Error('setting a scope sent nothing')
      return sent
    })
    expect(put?.path).toBe(`/api/users/${SUPERVISOR}/scopes`)

    const scopes = (put?.body?.['scopes'] ?? []) as Array<Record<string, unknown>>
    // Same complete-set semantics as the roles PUT, and the same reason for it. The
    // scope the account already holds must survive the write, or widening one scope
    // silently removes another.
    expect(
      scopes.map((scope) => scope['scope_ref']),
      'the PUT dropped the scopes the account already held',
    ).toContain('CEM')
    expect(
      scopes.map((scope) => scope['scope_ref']),
      'the PUT dropped the new scope the form just picked',
    ).toContain(SITE_GLD)
    for (const scope of scopes) {
      // `SCOPE_KINDS` is the CHECK in 0005_iam.sql. «كل المواقع» is not one of them,
      // and a scope the repository layer cannot key on is a predicate that matches
      // nothing — or, worse, one that is quietly dropped.
      expect(
        ['legal_entity', 'client', 'site', 'department', 'work_package'],
        `«${String(scope['scope_kind'])}» is not a data_scope.scope_kind`,
      ).toContain(scope['scope_kind'])
      expect(scope['valid_from'], 'a data scope with no start date is not dated').toMatch(
        /^\d{4}-\d{2}-\d{2}$/,
      )
    }
    expect(String(put?.body?.['reason'] ?? '').trim().length).toBeGreaterThan(2)
    expect(put?.headers.get('Idempotency-Key')).toBeTruthy()
  })

  it('refuses حفظ on an incomplete scope form instead of silently resending the old set', async () => {
    // Regression: «من تاريخ» is drawn `required` (GrantsEditor.tsx) but that used to be
    // cosmetic only — nothing stopped حفظ. `buildScopeGrants` (./A13/grants.ts) drops a
    // pending scope with no `validFrom`, so an admin who typed a reason but left the
    // date (or the row) blank got a PUT that resent only the scopes already held: a 200
    // with no error and no new row, and the dialogue closed as if the add had worked.
    serveDirectory()
    serve('GET', /^\/api\/sites$/, { body: listOf([siteGolden]) })
    serve('PUT', /^\/api\/users\/[^/]+\/scopes$/, { body: supervisorSami })
    mount()
    await waitFor(() => userRow('سامي العبادي'))

    openGrants('سامي العبادي')
    click(/نطاق|صلاحية البيانات|إضافة نطاق/)
    chooseOption('site', /موقع/)
    await waitFor(() => {
      const combobox = document.querySelector<HTMLInputElement>('input[role="combobox"]')
      if (!combobox) throw new Error('the scope-ref picker did not render')
      fireEvent.focus(combobox)
      const option = screen.queryAllByRole('option').find((candidate) => /الذهبي/.test(candidate.textContent ?? ''))
      if (!option) throw new Error('the Golden site option has not loaded into the picker yet')
      fireEvent.click(option)
    })
    typeReason('تغطية موقع الجولدن خلال إجازة المشرف')
    // «من تاريخ» left empty on purpose — the exact gap that used to slip through.

    const saveButton = click(/حفظ|تأكيد|إسناد/)
    expect(saveButton?.disabled, 'حفظ must refuse a scope with no start date').toBe(true)
    await waitFor(() => expect(callsTo('PUT', /\/scopes$/)).toHaveLength(0))
    expect(
      screen.queryAllByText(/تم(ت)? (منح|إسناد|حفظ)/),
      'the screen announced a scope grant it never sent',
    ).toHaveLength(0)
  })
})

// ── withdrawing a grant (PD-46, INV-10 — a period that CLOSES, not a row deleted) ──

describe('withdrawing a dated grant', () => {
  it('PUTs the complete role set minus the withdrawn row, with its own reason', async () => {
    serveDirectory()
    serve('PUT', /^\/api\/users\/[^/]+\/roles$/, { body: supervisorSami })
    mount()
    await waitFor(() => userRow('سامي العبادي'))

    openGrants('سامي العبادي')
    // Sami holds one live role (مشرف الموقع) and one that ENDED (رئيس القسم, 30/06).
    // Only the live one can be withdrawn — a closed period has nothing left to close.
    const withdrawButtons = screen.queryAllByRole('button', { name: /سحب/ })
    expect(withdrawButtons, 'the editor offers no way to withdraw a grant').toHaveLength(2)

    fireEvent.click(withdrawButtons[0]!)
    // Confirmation is its own act with its own reason (§5.8) — nothing is sent yet.
    await waitFor(() => expect(callsTo('PUT', /\/roles$/)).toHaveLength(0))
    const confirm = click(/تأكيد السحب/)
    expect(confirm?.disabled, 'a withdrawal with no reason must not be submittable').toBe(true)
    typeReason('انتهاء التكليف بالإشراف على الموقع')
    click(/تأكيد السحب/)

    const [put] = await waitFor(() => {
      const sent = callsTo('PUT', /^\/api\/users\/[^/]+\/roles$/)
      if (sent.length === 0) throw new Error('withdrawing a role sent nothing')
      return sent
    })
    expect(put?.path).toBe(`/api/users/${SUPERVISOR}/roles`)
    const grants = (put?.body?.['grants'] ?? []) as Array<Record<string, unknown>>
    // The complete set minus the withdrawn row: the ENDED period travels along
    // untouched (it is history), the live one is absent — that absence is what the
    // server closes (`setRoles`, users.admin.service.ts). No DELETE anywhere.
    expect(
      grants.map((grant) => grant['role_id']),
      'the withdrawn role is still in the set — nothing was withdrawn',
    ).not.toContain(ROLE_SITE_SUPERVISOR)
    expect(
      grants.map((grant) => grant['role_id']),
      'the ended period was dropped — a withdrawal must not rewrite history',
    ).toContain(ROLE_DEPARTMENT_HEAD)
    expect(String(put?.body?.['reason'] ?? '').trim().length).toBeGreaterThan(2)
    expect(put?.headers.get('Idempotency-Key')).toBeTruthy()
  })

  it('PUTs the complete scope set minus the withdrawn scope', async () => {
    serveDirectory()
    serve('GET', /^\/api\/sites$/, { body: listOf([siteGolden]) })
    serve('PUT', /^\/api\/users\/[^/]+\/scopes$/, { body: supervisorSami })
    mount()
    await waitFor(() => userRow('سامي العبادي'))

    openGrants('سامي العبادي')
    const withdrawButtons = screen.queryAllByRole('button', { name: /سحب/ })
    // Two live grants: the role (first table) and the site scope (second table).
    expect(withdrawButtons).toHaveLength(2)
    fireEvent.click(withdrawButtons[1]!)
    typeReason('انتهاء تغطية موقع سمنترا')
    click(/تأكيد السحب/)

    const [put] = await waitFor(() => {
      const sent = callsTo('PUT', /^\/api\/users\/[^/]+\/scopes$/)
      if (sent.length === 0) throw new Error('withdrawing a scope sent nothing')
      return sent
    })
    expect(put?.path).toBe(`/api/users/${SUPERVISOR}/scopes`)
    const scopes = (put?.body?.['scopes'] ?? []) as Array<Record<string, unknown>>
    expect(
      scopes.map((scope) => scope['scope_ref']),
      'the withdrawn scope is still in the set — nothing was withdrawn',
    ).not.toContain('CEM')
    expect(callsTo('PUT', /\/roles$/), 'a scope withdrawal must not touch the roles').toHaveLength(0)
    expect(String(put?.body?.['reason'] ?? '').trim().length).toBeGreaterThan(2)
  })
})

// ── deactivation (INV-10, §5.8) ─────────────────────────────────────────────

describe('deactivating an account', () => {
  it('posts the reason and leaves the row in the directory', async () => {
    serveDirectory()
    let deactivated = false
    serve('GET', USERS_PATH, () => ({
      body: usersList(
        DIRECTORY.map((row) =>
          row.id === SUPERVISOR && deactivated ? { ...row, status: 'deactivated' as const } : row,
        ),
        47,
      ),
    }))
    serve('POST', /^\/api\/users\/[^/]+\/deactivate$/, () => {
      deactivated = true
      return { body: { ...supervisorSami, status: 'deactivated' } }
    })

    mount()
    await waitFor(() => userRow('سامي العبادي'))

    fireEvent.click(within(userRow('سامي العبادي')).getByRole('button', { name: /تعطيل/ }))
    typeReason('انتهاء الانتداب إلى موقع سمنترا')
    click(/تأكيد|تعطيل الحساب|حفظ/)

    const [post] = await waitFor(() => {
      const sent = callsTo('POST', /\/deactivate$/)
      if (sent.length === 0) throw new Error('deactivation sent nothing')
      return sent
    })
    expect(post?.path).toBe(`/api/users/${SUPERVISOR}/deactivate`)
    expect(String(post?.body?.['reason'] ?? '').trim().length).toBeGreaterThan(2)
    expect(post?.headers.get('Idempotency-Key')).toBeTruthy()

    // Archival, not deletion (INV-10): the row stays and the status changes, because
    // an account that was live and is then erased is a period of access nobody can
    // account for. `user_account_deactivation_is_reasoned` says the same thing in the
    // database that the schema says on the wire.
    await waitFor(() => {
      const row = userRow('سامي العبادي')
      expect(row.textContent ?? '', 'the deactivated account disappeared from the directory').toMatch(
        /معطّل|معطل|ملغى|موقوف/,
      )
    })
  })

  it('will not deactivate without a reason, and does not flip the row locally', async () => {
    serveDirectory()
    serve('POST', /^\/api\/users\/[^/]+\/deactivate$/, { status: 422, body: REASON_REQUIRED })
    mount()
    const row = await waitFor(() => userRow('سامي العبادي'))

    fireEvent.click(within(userRow('سامي العبادي')).getByRole('button', { name: /تعطيل/ }))
    click(/تأكيد|تعطيل الحساب|حفظ/)

    await waitFor(() => expect(callsTo('POST', /\/deactivate$/)).toHaveLength(0))
    // The prototype's `toggleStatus` sets local state and flashes «تم تعطيل حساب…».
    // Nothing was sent, nothing was recorded, and the screen said it was done — which
    // is worse than an error, because the admin stops looking.
    expect(within(row).queryAllByText('موقوف'), 'the row was flipped without a request').toHaveLength(0)
    expect(screen.queryAllByText(/تم تعطيل/), 'a confirmation for a change nobody made').toHaveLength(0)
  })
})

// ── reactivation (the way back from INV-10's archive) ────────────────────────

describe('reactivating a deactivated account', () => {
  const deactivatedSami: UserRow = { ...supervisorSami, status: 'deactivated' }

  it('offers the action only on a deactivated row, and never «تعطيل» beside it', async () => {
    serveDirectory()
    serve('GET', USERS_PATH, { body: usersList([adminSelf, hrReem, deactivatedSami], 3) })
    mount()

    const deactivated = await waitFor(() => userRow('سامي العبادي'))
    expect(within(deactivated).queryAllByRole('button', { name: /إعادة تفعيل/ })).toHaveLength(1)
    expect(within(deactivated).queryAllByRole('button', { name: /^تعطيل$/ })).toHaveLength(0)

    // An account that is not deactivated has nothing to reactivate.
    const live = userRow('ريم الشوابكة')
    expect(within(live).queryAllByRole('button', { name: /إعادة تفعيل/ })).toHaveLength(0)
  })

  it('posts the reason to /reactivate and re-reads the directory', async () => {
    serveDirectory()
    let reactivated = false
    serve('GET', USERS_PATH, () => ({
      body: usersList(
        DIRECTORY.map((row) => (row.id === SUPERVISOR && !reactivated ? deactivatedSami : row)),
        47,
      ),
    }))
    serve('POST', /^\/api\/users\/[^/]+\/reactivate$/, () => {
      reactivated = true
      return { body: supervisorSami }
    })

    mount()
    await waitFor(() => userRow('سامي العبادي'))

    click(/إعادة تفعيل/)
    typeReason('عودة من الإجازة الطويلة')
    click(/تأكيد إعادة التفعيل/)

    const [post] = await waitFor(() => {
      const sent = callsTo('POST', /\/reactivate$/)
      if (sent.length === 0) throw new Error('reactivation sent nothing')
      return sent
    })
    expect(post?.path).toBe(`/api/users/${SUPERVISOR}/reactivate`)
    expect(String(post?.body?.['reason'] ?? '').trim().length).toBeGreaterThan(2)
    expect(post?.headers.get('Idempotency-Key')).toBeTruthy()

    // The server decides the restored status (`active`, or `invited` for an account
    // that never set a password), so the row reads what the re-read said, not a
    // local flip.
    await waitFor(() => {
      const row = userRow('سامي العبادي')
      expect(within(row).queryAllByText('نشط')).toHaveLength(1)
      expect(within(row).queryAllByRole('button', { name: /^تعطيل$/ })).toHaveLength(1)
    })
  })

  it('will not reactivate without a reason, and shows the server’s refusal when it comes', async () => {
    serveDirectory()
    serve('GET', USERS_PATH, { body: usersList([adminSelf, deactivatedSami], 2) })
    serve('POST', /^\/api\/users\/[^/]+\/reactivate$/, {
      status: 422,
      body: {
        code: 'ValidationFailed',
        message_ar: 'أُنهي هذا الحساب من جهة العميل؛ يُدعى المندوب من جديد بدل إعادة تفعيله',
        message_en: 'this client representative was offboarded; re-invite them instead of reactivating',
      },
    })
    mount()
    const row = await waitFor(() => userRow('سامي العبادي'))

    click(/إعادة تفعيل/)
    click(/تأكيد إعادة التفعيل/)
    await waitFor(() => expect(callsTo('POST', /\/reactivate$/)).toHaveLength(0))
    expect(within(row).queryAllByText('نشط'), 'the row was flipped without a request').toHaveLength(0)

    typeReason('رجع إلى العميل')
    click(/تأكيد إعادة التفعيل/)
    await waitFor(() => expect(callsTo('POST', /\/reactivate$/)).toHaveLength(1))
    await waitFor(() => expect(screen.queryAllByText(/يُدعى المندوب من جديد/).length).toBeGreaterThan(0))
    expect(within(userRow('سامي العبادي')).queryAllByText('نشط')).toHaveLength(0)
  })
})

// ── inviting a user (spec §2.5, the realm law) ──────────────────────────────

describe('inviting a user', () => {
  it('posts a staff invitation with no client_id, and shows the invited account', async () => {
    serveDirectory()
    let invited = false
    serve('GET', USERS_PATH, () => ({
      body: usersList(invited ? [...DIRECTORY, invitedNewcomer] : DIRECTORY, invited ? 48 : 47),
    }))
    serve('POST', /^\/api\/users\/invite$/, () => {
      invited = true
      // `InvitationIssued` (kernel/iam/phase1.ts): the account, the one-time token —
      // returned once, only its hash is stored — and the 72-hour expiry.
      return {
        body: {
          user: invitedNewcomer,
          token: 'f4c1e0a9b7d2',
          expiresAt: '2026-09-04T09:00:00+03:00',
        },
      }
    })

    mount()
    await waitFor(() => userRow('سامي العبادي'))

    click(/دعوة مستخدم/)
    typeInto(/الاسم|اسم المستخدم/, 'لمى الحوراني')
    typeInto(/الدخول|اسم الدخول|الحساب/, 'U-181')
    typeInto(/بريد|إيميل/, 'lama@tajwal.example')
    chooseOption(ROLE_DEPARTMENT_HEAD, /رئيس القسم/)
    click(/إرسال الدعوة/)

    const [post] = await waitFor(() => {
      const sent = callsTo('POST', /^\/api\/users\/invite$/)
      if (sent.length === 0) throw new Error('the invite form sent nothing')
      return sent
    })

    expect(post?.body?.['realm']).toBe('staff')
    // The realm law's quiet half (`inviteUserSchema`'s superRefine): a staff account
    // carrying a client_id reads like a harmless narrowing and is in fact an internal
    // account that a later scope join will treat as a customer's.
    expect(
      post?.body?.['client_id'] ?? null,
      'a staff invitation is carrying a client_id, which the API refuses',
    ).toBeNull()
    expect(post?.body?.['display_name']).toBe('لمى الحوراني')
    expect(post?.body?.['login']).toBe('U-181')
    // Where the invitation link goes. Without it the account exists and nobody can
    // ever accept it, and `contact_email` is a required field on the schema.
    expect(post?.body?.['contact_email']).toBe('lama@tajwal.example')
    // Role IDS, not the Arabic names: `roles: z.array(id)`.
    expect(post?.body?.['roles']).toEqual([ROLE_DEPARTMENT_HEAD])
    expect(Array.isArray(post?.body?.['scopes']), 'scopes is a required array, empty if none').toBe(true)
    expect(post?.headers.get('Idempotency-Key')).toBeTruthy()

    // Re-read, not appended: the row that matters is the one the server created.
    await waitFor(() => expect(userRow('لمى الحوراني')).toBeTruthy())
  })
})

// ── the field-visibility matrix (gate.md §3.10, second clause) ──────────────

describe('the field-visibility matrix is per role and has three values', () => {
  async function openFields(roleId: string, roleName: RegExp) {
    mount()
    await waitFor(() => userRow('سامي العبادي'))
    openTab(/ظهور الحقول/)
    chooseOption(roleId, roleName)
    await waitFor(() =>
      expect(
        callsTo('GET', FIELD_VIS_PATH).some((call) => call.path.includes(roleId)),
        `the fields tab never asked for GET /api/roles/${roleId}/field-visibility — ` +
          'it is still reading the module-level DEFAULT_FIELD_VIS',
      ).toBe(true),
    )
  }

  it("reads the selected role's matrix and names the columns it governs", async () => {
    serveDirectory()
    await openFields(ROLE_SITE_SUPERVISOR, /مشرف الموقع/)

    // `fieldVisibilityRowSchema` keys on `(entity, field)` as codes, and the matrix is
    // generated against real columns (`api/test/authz/matrix.ts`) precisely so a row
    // naming a column that does not exist is visible as a hole. «الأجر» cannot tell
    // `person.ss_registered_wage` from `employment_contract.pay_rate`, and those two
    // have different answers for six of the ten roles.
    await waitFor(() => expect(fieldRow('person', 'national_id')).toBeTruthy())
    expect(fieldRow('employment_contract', 'pay_rate')).toBeTruthy()
    expect(fieldRow('person_disbursement_profile', 'iban')).toBeTruthy()
    // Nine sensitive columns came back and the footer says so (INV-9).
    const text = (document.body.textContent ?? '').replace(/\s+/g, ' ')
    expect(text, 'the fields grid does not state how many columns it is over').toMatch(
      /(محسوب عن|الإجمالي عن)\s*9/,
    )
  })

  it('renders visible, masked and hidden as three states a reader can tell apart', async () => {
    // `data_entry` is the seeded role that carries all three at once — national_id
    // visible, ss_registered_wage masked, pay_rate hidden — which is why it is the one
    // this case selects. PD-26: `masked` says "this field exists and you may not read
    // it"; `hidden` removes the key so the caller cannot learn the value exists. A
    // checkbox has two positions, so it says the same thing about both, and the
    // difference between them is the whole of gate.md §3.10's second clause.
    serveDirectory()
    await openFields(ROLE_DATA_ENTRY, /مدخل بيانات/)

    const shown = {
      visible: visibilityShown('person', 'national_id'),
      masked: visibilityShown('person', 'ss_registered_wage'),
      hidden: visibilityShown('employment_contract', 'pay_rate'),
    }
    for (const [name, value] of Object.entries(shown)) {
      expect(
        value,
        `the grid has no three-valued control for the ${name} column — ` +
          '`masked` and `hidden` cannot both be «unticked»',
      ).not.toBe('')
    }
    expect(new Set(Object.values(shown)).size, 'two of the three visibilities render alike').toBe(3)
  })

  it('PUTs the whole matrix when a column is set to hidden, with a reason', async () => {
    serveDirectory()
    let matrix = SUPERVISOR_MATRIX
    serve('GET', FIELD_VIS_PATH, () => ({ body: listOf(matrix) }))
    serve('PUT', FIELD_VIS_PATH, (_match, request) => {
      matrix = (request.body?.['rows'] ?? []) as FieldVisibilityRow[]
      return { body: listOf(matrix) }
    })
    await openFields(ROLE_SITE_SUPERVISOR, /مشرف الموقع/)

    setVisibility('person', 'national_id', 'hidden')
    typeReason('قرار حماية البيانات — مشرفو المواقع لا يحتاجون الرقم الوطني')
    click(/حفظ|تأكيد|اعتماد/)

    const [put] = await waitFor(() => {
      const sent = callsTo('PUT', FIELD_VIS_PATH)
      if (sent.length === 0) throw new Error('changing a column visibility sent nothing')
      return sent
    })
    expect(put?.path).toBe(`/api/roles/${ROLE_SITE_SUPERVISOR}/field-visibility`)

    const rows = (put?.body?.['rows'] ?? []) as FieldVisibilityRow[]
    // The role's WHOLE matrix in one payload (`setFieldVisibilitySchema`), because the
    // audit event's before/after is what somebody reads a year later, and because the
    // fields tab is a grid the user edits as a grid. Sending only the changed cell
    // makes the audit row unreadable without replaying every earlier one.
    expect(rows.length, 'the PUT sent a delta; the payload is the role\'s whole matrix').toBe(9)
    expect(
      rows.find((row) => row.entity === 'person' && row.field === 'national_id')?.visibility,
      'the national id was not set to hidden',
    ).toBe('hidden')
    // And nothing else moved. A grid that re-derives every cell from its own state can
    // quietly unmask a column nobody touched — the primary key is (role, entity, field)
    // and the last write wins.
    expect(
      rows.find((row) => row.entity === 'person' && row.field === 'ss_registered_wage')?.visibility,
      'an untouched column changed value in the same PUT',
    ).toBe('masked')

    expect(String(put?.body?.['reason'] ?? '').trim().length).toBeGreaterThan(2)
    expect(put?.headers.get('Idempotency-Key')).toBeTruthy()
  })

  it('will not change a visibility without a reason, and shows the 422 if one is reached', async () => {
    serveDirectory()
    serve('PUT', FIELD_VIS_PATH, { status: 422, body: REASON_REQUIRED })
    await openFields(ROLE_SITE_SUPERVISOR, /مشرف الموقع/)

    setVisibility('person', 'national_id', 'hidden')

    // The prompt is half the rule here too, and this is the change §5.8 singles out:
    // "unmasking a column is the change nobody should make silently".
    expect(
      screen.queryAllByLabelText(/سبب/).length,
      'changing a column visibility asks for no reason at all',
    ).toBeGreaterThan(0)

    click(/حفظ|تأكيد|اعتماد/)

    // Unmasking — or masking — a column is the change nobody should make silently
    // (§5.8, `setFieldVisibility`). The client refuses first; and if a refusal is
    // reached anyway, the server's own words are what the admin is shown, not a
    // generic failure toast.
    await waitFor(() => {
      const sent = callsTo('PUT', FIELD_VIS_PATH)
      if (sent.length === 0) {
        expect(sent, 'no reason, no request — as intended').toHaveLength(0)
        return
      }
      expect(
        screen.getAllByText(REASON_REQUIRED.message_ar).length,
        'the 422 came back and the admin was not told what it said',
      ).toBeGreaterThan(0)
    })
  })

  it('holds no employee data of its own — the preview is of the matrix, not of a person', async () => {
    serveDirectory()
    await openFields(ROLE_SITE_SUPERVISOR, /مشرف الموقع/)

    // A-13's permission is `iam.user_account.read`. Reading a person to demonstrate
    // masking would be an AUDITED read of person data (§7.3) performed by a screen
    // whose user may hold no `identity.person.read` at all — and the prototype does
    // something worse than that: it holds a real national id and an IBAN in the
    // browser and paints bullets over them client-side, which is the one thing
    // CONVENTIONS §4 says the UI never does («field visibility is projection filtering
    // server-side; the UI reflects it, never implements it»).
    const sample = EMPLOYEES.find((e) => e.nationalId && e.advanceBalance > 0) ?? EMPLOYEES[0]!
    for (const secret of [sample.nationalId, sample.iban, sample.jobNo, sample.name]) {
      if (!secret) continue
      expect(
        (document.body.textContent ?? '').includes(secret),
        `A-13 is rendering a real employee's ${secret === sample.name ? 'name' : 'data'} ` +
          'from the seed fixture — the masked preview must be built from the role\'s ' +
          'visibility rows, and hold no person at all',
      ).toBe(false)
    }
    // What the preview may show is the mask itself, exactly as the API sends it: a
    // masked field arrives as «•••» with a sibling `_masked` map, and a hidden field's
    // key is absent (PD-26).
    expect(
      screen.getAllByText(/•••/).length,
      'the masked columns are not shown as the mask the API actually sends',
    ).toBeGreaterThan(0)
  })
})

// ── the role/permission grid (no endpoint in phase 1) ───────────────────────

describe('the role/permission matrix is a reference, not an editor', () => {
  it('does not offer a tick that records nothing', async () => {
    serveDirectory()
    mount()
    await waitFor(() => userRow('سامي العبادي'))
    openTab(/مصفوفة الأدوار/)

    // `role_permission` is seeded from `api/test/authz/matrix.ts`, every seeded role is
    // `is_system`, and phase 1 exposes no endpoint over it — not `GET`, not `PUT`
    // (`RoleFieldVisibilityController` serves `{id}/field-visibility` and nothing
    // else). So a cell that ticks changes nothing now and would be reverted by the next
    // `pnpm db:seed` even if it did. The grid stays — it is the authorisation matrix
    // made legible, which is worth a tab — and it stays READ-ONLY (DS-59).
    const cells = screen.queryAllByRole('checkbox') as HTMLInputElement[]
    for (const cell of cells) {
      expect(
        cell.disabled,
        'the permission grid offers an editable tick for a matrix no endpoint can change',
      ).toBe(true)
    }

    const [first] = cells
    if (first) {
      const before = first.checked
      fireEvent.click(first)
      expect(first.checked, 'the permission grid changed under the admin with nothing recorded').toBe(
        before,
      )
    }
    expect(writes(), 'the permission grid sent a write to an endpoint that does not exist').toHaveLength(0)
  })
})
