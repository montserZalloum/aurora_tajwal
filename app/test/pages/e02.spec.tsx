import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  DisbursementProfile,
  EmploymentContractRow,
  PersonDocument,
  PersonIdentifierRow,
  PersonRow,
} from '@tajwal/contracts'
import E02EmployeeFile from '../../src/pages/employee/E02EmployeeFile'
import { TESTIDS } from '../../src/testids'
import { todayIso } from '../../src/lib/iso-date'
import { FEATURED } from '@tajwal/seed-data'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'

/**
 * E-2 «ملف الموظف» against the real API (spec §5, the E-2 bullet).
 *
 * Automates gate.md §3 check 2 in full — *"E-2 for عتويل: two contracts listed with
 * rates as monospace LTR strings; the SS wage is visible for HR. As a site supervisor
 * the same file shows «•••» for the SS wage and the national id"* — and the E-2 half
 * of check 10, *"set `person.national_id` to hidden for site supervisors → E-2 as the
 * supervisor no longer shows the key at all"*. What is left for a human at the gate is
 * confirming it against a running server with two real logins, not discovering whether
 * masking survives the trip to the pixel.
 *
 * The screen is approved UI (PD-6): it is wired in place, never rewritten. Today it
 * reads `FEATURED` and the module-level `INITIAL_DOCS` / `CANDIDATE_TAGS` constants in
 * `E02EmployeeFile.tsx` — one invented man, حسن كامل المومني, job number 80010 — so
 * every assertion below about API data fails. That is the point.
 *
 * Four things this file exists to pin down, because each of them is a way the file of a
 * real person goes wrong quietly:
 *
 *   **A mask is the server's answer, not the client's decoration.** PD-26: a masked
 *   field arrives as the literal `'•••'` with a sibling `_masked` map, and a HIDDEN
 *   field's key is ABSENT. So the page renders exactly what arrived, has no path that
 *   could un-mask it, and cannot tell "hidden from you" from "never recorded" — which is
 *   deliberate. `A13Users.tsx` already invents its own `•••.•••` for an invisible amount;
 *   E-2 doing the same would show a mask the server did not send, over a value the server
 *   may not have masked.
 *
 *   **Tags belong to the CONTRACT.** PD-10 and PD-33, third meeting §5.4: the PRD's
 *   `person.tags[]` column was deliberately not created. عتويل holds two contracts and
 *   the rules that price them target the contract's tags — merging both sets onto the man
 *   is how one contract's night-shift premium starts paying the other one.
 *
 *   **Money and rates are STRINGS.** `"1.2500"` and `"2.2500"` are عتويل's two live
 *   hourly rates (case A2, س53). A round trip through `Number()` and the prototype's
 *   three-decimal `fmtMoney` renders `"1.250"`, which looks right and is not what the
 *   contract says.
 *
 *   **Every read of this file is an audit event.** CONVENTIONS §4 and spec §2.7: the
 *   person, the contracts, the disbursement profile and the documents are all audited
 *   reads. That has a UI consequence — a page that re-fetches the man on every tab click
 *   writes audit rows no human caused, and the gate counts those rows.
 *
 * Two deliberate choices worth stating once:
 *
 *   `fetch` is stubbed with `vi.stubGlobal`, not msw. tasks.md suggests msw; msw is not
 *   installed and `app/test/api-client.spec.ts`, `auth-boundary.spec.tsx` and the five p0
 *   page specs already share a working fetch-stub pattern. One convention beats two.
 *
 *   Every mocked payload is the shape the server really sends, taken from the landed
 *   controllers and the Zod schemas rather than invented — and typed against
 *   `@tajwal/contracts` so the compiler says so: `PersonRow` from
 *   `PersonController.get`, `PersonIdentifierRow[]` from `listIdentifiers` (a BARE
 *   ARRAY — that endpoint has no envelope), `ListResponse<EmploymentContractRow>` from
 *   `PersonContractController.forPerson`, the projected `DisbursementProfile` from
 *   `DisbursementController.get` (which answers `null`, not 404, for a man with no
 *   channel yet), and `PersonDocument[]` from `PersonDocumentController.list`.
 *
 * `GET /persons/{id}/contracts` is stubbed here although the task list names four
 * endpoints: gate.md §3.2's first clause is about the two contracts and their rates, and
 * PD-10's tags are joined onto the contract row. A spec that left it out could not
 * automate the check it is named after. Site, department and job-title NAMES are not
 * asserted — the contract row carries ids, and resolving them against the org lookups is
 * E-3's brief, not this screen's.
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const E2 = screenDef('E-2')
const E3 = screenDef('E-3')

// ── the fixture: عتويل علي سالم, case A2 ─────────────────────────────────────
//
// `api/db/seed/p1/witness-persons.ts` seeds him with master job number 82401, national
// id 9990000002 and hire date 2026-05-01, holding two live Cementra «Other» contracts at
// 1.2500 and 2.2500 hourly — two rows the source sheet claimed were both 2.25. gate.md
// §3.2 opens his file twice, as HR and as a site supervisor, and asks whether the same
// file says two different things about the same man. It has to.

const ATWIL = '01PERSON000000000000ATWIL'
const CONTRACT_A = '01CONTRACT0000000ATWIL001'
const CONTRACT_B = '01CONTRACT0000000ATWIL002'
const TAG_NIGHT = '01TAG0000000000000000NGHT'
const TAG_HOUSING = '01TAG0000000000000000HSGD'
const IDENT_JOB_NUMBER = '01IDENT00000000000ATWIL01'
const IDENT_BADGE = '01IDENT00000000000ATWIL02'
const IDENT_BIOTIME = '01IDENT00000000000ATWIL03'
const PROFILE = '01DISBURSEMENT0000ATWIL01'
const DOC_ID_SCAN = '01DOCUMENT00000000ATWIL01'
const DOC_CONTRACT_SCAN = '01DOCUMENT00000000ATWIL02'
const HR = '01USER0000000000000000001'

const ATWIL_NAME = 'عتويل علي سالم'
const ATWIL_JOB_NUMBER = '82401'
const ATWIL_NATIONAL_ID = '9990000002'

/**
 * `GET /api/persons/{id}` as `hr` sees it — every maskable key present with its value.
 *
 * `ss_registered_wage` is a decimal string at `NUMERIC(18,4)`, so `"600.0000"` and not
 * `600`: the four places are the column's, and a client that re-scales them has decided
 * for itself how precisely the subscription wage was recorded.
 */
const atwilForHr: PersonRow = {
  id: ATWIL,
  legal_entity_id: 'TAJWAL',
  master_job_number: ATWIL_JOB_NUMBER,
  name_ar: ATWIL_NAME,
  name_en: null,
  national_id: ATWIL_NATIONAL_ID,
  passport_no: null,
  nationality_id: '01NATIONALITY000000000JOR',
  hire_date: '2026-05-01',
  birth_date: '1984-03-11',
  gender: 'male',
  status: 'active',
  ss_registered_wage: '600.0000',
  ss_enrolled: true,
  ss_enrolled_from: '2026-05-01',
  ss_number: 'SS-82401',
  fingerprint_exempt: false,
  primary_contract_id: CONTRACT_A,
  phone: '0790000002',
  notes: null,
  merged_into_person_id: null,
  merged: false,
  archived_at: null,
  created_at: '2026-05-01T06:00:00.000Z',
}

/**
 * The same man read by `site_supervisor` (spec §2.5's visibility matrix): the four
 * sensitive keys come back as the literal `'•••'` with `_masked` naming them.
 *
 * The value is a sentinel and not `null` on purpose — a null would let the client say
 * «لا يوجد رقم وطني» about a man whose national id is on file, and PD-26 exists because
 * "you may not see this" and "this was never recorded" are different facts.
 */
const atwilForSupervisor: PersonRow = {
  ...atwilForHr,
  national_id: '•••',
  passport_no: '•••',
  birth_date: '•••',
  ss_registered_wage: '•••',
  _masked: {
    national_id: true,
    passport_no: true,
    birth_date: true,
    ss_registered_wage: true,
  },
}

/**
 * The same man again after gate.md §3.10 sets `person.national_id` to **hidden** for site
 * supervisors: the key is gone from the JSON entirely and is named nowhere, `_masked`
 * included. `project()` in `api/src/kernel/iam/index.ts` does exactly this — `continue`,
 * no key, no marker — because mentioning a hidden field would confirm it exists.
 */
const atwilHiddenNationalId: PersonRow = {
  ...atwilForSupervisor,
  // A FRESH map, not the spread's shared reference: deleting a key out of the one
  // `atwilForSupervisor` holds would quietly un-mask the national id for every other
  // test in this file, and the two fixtures would stop being two fixtures.
  _masked: { passport_no: true, birth_date: true, ss_registered_wage: true },
}
delete atwilHiddenNationalId.national_id

/** The list envelope every list endpoint returns (CONVENTIONS §4, `ListResponse`). */
function listOf<T>(rows: readonly T[], totals: Record<string, unknown> = {}) {
  return { rows, total_row_count: rows.length, totals }
}

/**
 * One live contract, exactly as `PersonContractController.forPerson` returns it. `tags`
 * is joined from `tag_membership(subject_kind = 'contract')` at query time (PD-33) — it
 * is not a column, and it is not on the person.
 */
function contractOf(overrides: Partial<EmploymentContractRow> & { id: string }): EmploymentContractRow {
  return {
    legal_entity_id: 'TAJWAL',
    person_id: ATWIL,
    site_id: '01SITE00000000000000CEM01',
    department_id: '01DEPARTMENT000000CEM0004',
    work_package_id: null,
    job_title_id: '01JOBTITLE00000000000JT01',
    grade_id: '01GRADE0000000000000GR01',
    contract_type_id: '01CONTRACTTYPE0000000PERM',
    attendance_type: 'شفتات',
    effective_from: '2026-07-01',
    effective_to: null,
    pay_rate_kind: 'hourly',
    pay_rate: '1.2500',
    billing_title_id: null,
    billing_rate: null,
    overtime_eligible: true,
    is_primary: false,
    pay_model_override_id: null,
    device_work_code: null,
    supersedes_contract_id: null,
    status: 'active',
    closed_reason_code_id: null,
    tags: [],
    created_at: '2026-07-01T06:00:00.000Z',
    ...overrides,
  }
}

/**
 * The two rows gate.md §3.2 asks a human to look at. Different titles at one site, which
 * is legal and normal (FR-EMP-2); different rates, which is the case; and DIFFERENT TAG
 * SETS, which is what makes the tags-per-contract assertion possible at all. «وردية
 * ليلية» is true of one posting and not of the other, and a rule that pays a night
 * premium targets the contract.
 */
const CONTRACT_TAG_IDS = [TAG_NIGHT, TAG_HOUSING]
const CONTRACT_TAG_NAMES = ['وردية ليلية', 'سكن مؤمن']

const contractsForHr: EmploymentContractRow[] = [
  contractOf({
    id: CONTRACT_A,
    pay_rate: '1.2500',
    is_primary: true,
    tags: [CONTRACT_TAG_IDS[0]!],
  }),
  contractOf({
    id: CONTRACT_B,
    job_title_id: '01JOBTITLE00000000000JT02',
    pay_rate: '2.2500',
    tags: [CONTRACT_TAG_IDS[1]!],
  }),
]

/** The same pair for a supervisory role: both rates masked (spec §2.5's field rows). */
const contractsForSupervisor: EmploymentContractRow[] = contractsForHr.map((row) => ({
  ...row,
  pay_rate: '•••',
  _masked: { pay_rate: true },
}))

/**
 * `GET /api/persons/{id}/identifiers` — the paged list envelope
 * (`PersonController.listIdentifiers` returns `{rows,total_row_count,totals}`).
 *
 * Three chains, one row each per period (case A1): the internal reference that mirrors
 * the master job number, a client badge scoped to a device serial, and a BioTime id
 * scoped to a site. The two scopes are different columns because the two systems scope
 * differently, and `valid_to: null` means still live — not "missing".
 */
const identifiersForAtwil: PersonIdentifierRow[] = [
  {
    id: IDENT_JOB_NUMBER,
    person_id: ATWIL,
    kind: 'internal_reference',
    value: ATWIL_JOB_NUMBER,
    scope_device_serial: null,
    scope_site_id: null,
    valid_from: '2026-05-01',
    valid_to: null,
    source: 'seed',
    created_at: '2026-05-01T06:00:00.000Z',
  },
  {
    id: IDENT_BADGE,
    person_id: ATWIL,
    kind: 'client_badge',
    value: 'TB121',
    scope_device_serial: 'CEM-DEV-01',
    scope_site_id: null,
    valid_from: '2026-05-01',
    valid_to: '2026-07-01',
    source: 'import',
    created_at: '2026-05-01T06:00:00.000Z',
  },
  {
    id: IDENT_BIOTIME,
    person_id: ATWIL,
    kind: 'biotime_id',
    value: '12',
    scope_device_serial: null,
    scope_site_id: '01SITE00000000000000CEM01',
    valid_from: '2026-07-01',
    valid_to: null,
    source: 'import',
    created_at: '2026-07-01T06:00:00.000Z',
  },
]

const identifiersResponse = listOf(identifiersForAtwil, { live_count: 2 })

/** `GET /api/persons/{id}/disbursement` after `project()` — the bank channel, visible. */
const disbursementForHr: DisbursementProfile = {
  id: PROFILE,
  person_id: ATWIL,
  channel: 'bank',
  bank_id: '01BANK000000000000000AHLI',
  iban: 'JO94CBJO0010000000000131000302',
  swift: 'CBJOJOAX',
  account_name_en: 'ATWIL ALI SALEM',
  exchange_house_id: null,
  exchange_house: null,
  wallet_provider: null,
  wallet_phone: null,
  valid_from: '2026-05-01',
  valid_to: null,
}

/**
 * `GET /api/lookups/banks` and `/lookups/exchange-houses` — the two catalogues the
 * disbursement tab picks from (§7-7, 0611).
 *
 * The SWIFT on `AHLI` here deliberately DIFFERS from the one on the profile above
 * (`CBJOJOAX`): the BIC the screen must show is the one on the bank the operator has
 * chosen, not the one the last save happened to store, and a fixture where the two agree
 * cannot tell those apart. The second bank carries no BIC at all, which is an ordinary
 * row — several local banks are paid by IBAN alone.
 */
const BANK_AHLI = '01BANK000000000000000AHLI'
const BANK_NOBIC = '01BANK00000000000000NOBIC'
const HOUSE_ALAWNEH = '01EXCH00000000000000ALAWN'

const banksCatalogue = [
  { id: BANK_AHLI, name_ar: 'البنك الأهلي الأردني', name_en: 'Jordan Ahli Bank', swift: 'JONBJOAX', archived_at: null, usage_count: 3 },
  { id: BANK_NOBIC, name_ar: 'بنك بلا سويفت', name_en: null, swift: null, archived_at: null, usage_count: 0 },
]

const exchangeHousesCatalogue = [
  { id: HOUSE_ALAWNEH, name_ar: 'العلاونة للصرافة', name_en: null, archived_at: null, usage_count: 12 },
  { id: '01EXCH0000000000000KHALDI', name_ar: 'الخالدي للصرافة', name_en: null, archived_at: null, usage_count: 0 },
]

const nationalitiesCatalogue = [
  { id: '01NATIONALITY000000000JOR', code: 'JO', name_ar: 'أردني', name_en: 'Jordanian', archived_at: null, usage_count: 40 },
  { id: '01NATIONALITY000000000EGY', code: 'EG', name_ar: 'مصري', name_en: 'Egyptian', archived_at: null, usage_count: 12 },
]

/**
 * The projected shape a supervisory role gets. `_masked` is not on `DisbursementProfile`
 * because it is not part of the row — `project()` adds it on the way out, per caller, so
 * the read type is widened here exactly as far as the projector actually widens it.
 */
type ProjectedDisbursement = DisbursementProfile & {
  _masked?: { iban?: true; wallet_phone?: true }
}

const disbursementForSupervisor: ProjectedDisbursement = {
  ...disbursementForHr,
  iban: '•••',
  _masked: { iban: true },
}

/** `GET /api/persons/{id}/documents` — the paged ObjectStore list envelope. */
const documentsForAtwil: PersonDocument[] = [
  {
    id: DOC_ID_SCAN,
    person_id: ATWIL,
    kind: 'id_passport',
    title: 'جواز السفر ٢٠٣١',
    object_key: 'person/01PERSON000000000000ATWIL/id-scan.jpg',
    content_type: 'image/jpeg',
    uploaded_by: HR,
    uploaded_at: '2026-05-02T07:15:00.000Z',
    verified_by: HR,
    verified_at: '2026-05-03T08:00:00.000Z',
    ocr_fields: null,
    expires_on: '2031-05-01',
    archived_at: null,
  },
  {
    id: DOC_CONTRACT_SCAN,
    person_id: ATWIL,
    kind: 'contract_scan',
    // Filed before migration 0612 existed. Nothing invents a title for it.
    title: null,
    object_key: 'person/01PERSON000000000000ATWIL/contract.pdf',
    content_type: 'application/pdf',
    uploaded_by: HR,
    uploaded_at: '2026-07-01T09:40:00.000Z',
    verified_by: null,
    verified_at: null,
    ocr_fields: null,
    expires_on: null,
    archived_at: null,
  },
]

const documentsResponse = listOf(documentsForAtwil)

/** `permission.guard.ts`'s refusal, envelope and Arabic message verbatim. */
const PERMISSION_DENIED = {
  code: 'PermissionDenied',
  message_ar: 'ليست لديك صلاحية لهذا الإجراء',
  message_en: 'this action requires one of: identity.person.read, portals.person.read',
  details: { required: ['identity.person.read', 'portals.person.read'] },
  trace_id: '01TRACE00000000000000E021',
}

// ── the session, for the «إدارة العقود» link into E-3 (`matrix.ts`) ──────────
//
// Mirrors `MeResponse` (`app/src/api/auth.ts`), the same shape `a02.spec.tsx` already
// stubs `GET /api/auth/me` with. `hr` holds `identity.contract.read` (`matrix.ts`);
// `external_client_rep` does not — the exact gap the link must not paper over.
const ME_HR = {
  user: { id: HR, login: 'hr@tajwal.jo', display_name: 'موارد بشرية' },
  realm: 'staff',
  roles: ['hr'],
  permissions: [
    'identity.person.read', 'identity.contract.read',
    // `matrix.ts`: hr holds both. Reading the documents is what opens the tab and what
    // the download needs; uploading is the separate grant `internal_auditor` lacks.
    'identity.document.read', 'identity.document.upload',
  ],
  scopes: [],
  field_visibility: {},
}

const ME_EXTERNAL_CLIENT_REP = {
  ...ME_HR,
  user: { id: '01USER0000000000000ECR01', login: 'rep@client.jo', display_name: 'مندوب العميل' },
  roles: ['external_client_rep'],
  permissions: ['identity.person.read'],
}

// ── the fetch stub ──────────────────────────────────────────────────────────

type Reply = {
  status?: number
  body: unknown
  /**
   * Response headers beyond `content-type: application/json`. One route in this screen
   * does not answer in JSON at all — `GET /documents/{id}/content` sends the bytes with
   * the name to save them under in `Content-Disposition` — and a stub that could only
   * produce JSON would have made that route untestable here.
   */
  headers?: Record<string, string>
}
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
/** The `download` name of every anchor the page clicked — one per saved file. */
let saved: string[] = []
let savedTypes: string[] = []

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
      const { status = 200, body, headers } = typeof route.reply === 'function' ? route.reply(match, init) : route.reply
      // A response FACTORY, not a shared response: a body stream can be consumed
      // once, and a real `fetch` hands back a fresh object per call
      // (`app/test/api-client.spec.ts`). Two components reading the same query
      // must not make the second one look broken.
      return Promise.resolve(
        new Response(typeof body === 'string' ? body : JSON.stringify(body), {
          status,
          headers: { 'content-type': 'application/json', ...headers },
        }),
      )
    }

    // Nothing in this file answers that request. Returned as an envelope rather
    // than thrown, so the failure shows up as an unhandled route in the message
    // instead of being flattened into the client's generic NetworkError.
    return Promise.resolve(
      new Response(
        JSON.stringify({
          code: 'NoRouteInSpec',
          message_ar: 'لا يوجد ردّ معرّف لهذا الطلب في هذا الاختبار',
          message_en: `e02.spec.tsx has no route for ${method} ${url}`,
        }),
        { status: 501, headers: { 'content-type': 'application/json' } },
      ),
    )
  })
  vi.stubGlobal('fetch', fetchMock)

  // jsdom implements neither half of the object-URL API and does not navigate, so the
  // three lines `saveFile` needs to hand a blob to the browser have to be supplied here.
  // What is ASSERTED is the `download` attribute — the name the operator's file is saved
  // under is the whole point of the header the server sends, and it is the one part of a
  // download a test can see.
  saved = []
  savedTypes = []
  // Assigned onto the real `URL` rather than stubbed over it: react-router calls
  // `new URL(...)`, so a replacement object that is not a constructor takes the router
  // down with it.
  URL.createObjectURL = (blob: Blob) => {
    savedTypes.push(blob.type)
    return 'blob:e02-spec'
  }
  URL.revokeObjectURL = () => undefined
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    saved.push(this.download)
  })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  Reflect.deleteProperty(URL, 'createObjectURL')
  Reflect.deleteProperty(URL, 'revokeObjectURL')
})

const PERSON = new RegExp(`^/api/persons/${ATWIL}(\\?|$)`)
const CONTRACTS = new RegExp(`^/api/persons/${ATWIL}/contracts(\\?|$)`)
const IDENTIFIERS = new RegExp(`^/api/persons/${ATWIL}/identifiers(\\?|$)`)
const DISBURSEMENT = new RegExp(`^/api/persons/${ATWIL}/disbursement(\\?|$)`)
const DOCUMENTS = new RegExp(`^/api/persons/${ATWIL}/documents(\\?|$)`)
/** `GET /documents/{id}/content` — the bytes, not a row. Keyed on the DOCUMENT's id. */
const DOCUMENT_CONTENT = /^\/api\/documents\/[^/]+\/content(\?|$)/
const BANKS = /^\/api\/lookups\/banks(\?|$)/
const EXCHANGE_HOUSES = /^\/api\/lookups\/exchange-houses(\?|$)/
const NATIONALITIES = /^\/api\/lookups\/nationalities(\?|$)/
const ME = /^\/api\/auth\/me$/
const EMPLOYEE_TAGS = [
  { id: TAG_NIGHT, name_ar: 'وردية ليلية', applies_to: ['contract'], retired_at: null },
  { id: TAG_HOUSING, name_ar: 'سكن مؤمن', applies_to: ['contract'], retired_at: null },
]

/** The file as HR sees it: everything visible, both contracts live, a bank channel. */
function serveAsHr() {
  serve('GET', PERSON, { body: atwilForHr })
  serve('GET', CONTRACTS, { body: listOf(contractsForHr) })
  serve('GET', IDENTIFIERS, { body: identifiersResponse })
  serve('GET', DISBURSEMENT, { body: disbursementForHr })
  serve('GET', DOCUMENTS, { body: documentsResponse })
  serve('GET', BANKS, { body: listOf(banksCatalogue) })
  serve('GET', EXCHANGE_HOUSES, { body: listOf(exchangeHousesCatalogue) })
  serve('GET', NATIONALITIES, { body: listOf(nationalitiesCatalogue) })
  serve('GET', /^\/api\/tags(\?|$)/, { body: listOf(EMPLOYEE_TAGS) })
  serve('GET', ME, { body: ME_HR })
}

/** The same file as a site supervisor: the sensitive keys come back as `'•••'`. */
function serveAsSupervisor() {
  serveAsHr()
  serve('GET', PERSON, { body: atwilForSupervisor })
  serve('GET', CONTRACTS, { body: listOf(contractsForSupervisor) })
  serve('GET', DISBURSEMENT, { body: disbursementForSupervisor })
}

/**
 * The id reaches the page from the route. `src/nav/screens.ts` is not this task's file to
 * edit and its `path` column is the flat `/employee/file`, so a wired E-1 row click can
 * only carry the id as `?id=`; a later phase that gives the screen a `:id` segment must
 * not break this spec either. Both are supplied and both resolve to the same person, so
 * these tests constrain the DATA and not the plumbing that carries the id.
 */
let location = ''

function LocationProbe() {
  const current = useLocation()
  location = `${current.pathname}${current.search}`
  return null
}

function mount(personId: string = ATWIL) {
  location = ''
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[`${E2.path}/${personId}?id=${personId}`]}>
        <LocationProbe />
        <Routes>
          <Route path={`${E2.path}/:id`} element={<E02EmployeeFile screen={E2} />} />
          <Route path={E2.path} element={<E02EmployeeFile screen={E2} />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

function callsTo(method: string, pattern: RegExp) {
  return calls.filter((call) => call.method === method && pattern.test(call.url))
}

function headerOf(init: RequestInit, name: string): string | undefined {
  return new Headers(init.headers as HeadersInit | undefined).get(name) ?? undefined
}

/**
 * The value a control is showing: the selected option for a `Select`, `.value` otherwise.
 * A form field's contents are not text nodes, so a leak that hides in an `<input value>`
 * is invisible to `textContent` — and E-2 is a form.
 */
function controlText(el: Element): string {
  if (el instanceof HTMLSelectElement) return el.selectedOptions[0]?.textContent ?? el.value
  return (el as HTMLInputElement | HTMLTextAreaElement).value
}

/** Everything rendered on the page, form values included, whitespace-normalised. */
function pageText(): string {
  const controls = Array.from(document.querySelectorAll('input, textarea, select')).map(controlText)
  return [document.body.textContent ?? '', ...controls].join(' ').replace(/\s+/g, ' ')
}

/** The same, for one row — a table cell in this design system is often a control. */
function rowText(row: HTMLElement): string {
  const controls = Array.from(row.querySelectorAll('input, textarea, select')).map(controlText)
  return [row.textContent ?? '', ...controls].join(' ').replace(/\s+/g, ' ')
}

/**
 * The five sections of the approved layout. Named by the words the prototype's own tab
 * labels use, because PD-6 wires this screen in place — the labels are not the wiring
 * lane's to rewrite, and a test that matched on an exact string would still be the wrong
 * kind of brittle.
 */
const TABS = {
  basic: /البيانات الأساسية/,
  compliance: /الضمان|الامتثال/,
  disbursement: /الصرف|المالية/,
  identifiers: /معرّفات|الأجهزة/,
  documents: /الوثائق|التاغات/,
} as const

function openTab(which: keyof typeof TABS) {
  const [tab] = screen.queryAllByRole('button', { name: TABS[which] })
  if (!tab) throw new Error(`E-2 has no «${which}» section to open`)
  fireEvent.click(tab)
}

/**
 * The wrapper of the field whose label matches, whatever primitive holds the value.
 *
 * A masked field SHOULD stop being an `<Input>` once it is wired — `ReadOnly` (DS-33) is
 * what a value you may look at and not touch renders as. So these tests read the field
 * through its label rather than through a control type, and stay true whichever of the
 * two the wiring lane chooses.
 */
function fieldBox(label: RegExp): HTMLElement {
  const found = Array.from(document.querySelectorAll('label')).find((node) =>
    label.test((node.textContent ?? '').replace(/\s+/g, ' ')),
  )
  const box = found?.parentElement
  if (!box) throw new Error(`E-2 shows no field labelled ${label} on the open section`)
  return box
}

/** What a reader sees in that field: rendered text plus the value of any control in it. */
function fieldText(label: RegExp): string {
  return rowText(fieldBox(label)).trim()
}

/** Type into the first text control a field offers — how an operator edits it. */
function typeInto(label: RegExp, value: string) {
  const [input] = Array.from(
    fieldBox(label).querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea'),
  )
  if (!input) throw new Error(`the field ${label} offers nothing to type into`)
  fireEvent.change(input, { target: { value } })
}

/** Controls in that field an operator could actually type into and submit. */
function editableControlsIn(label: RegExp): HTMLElement[] {
  return Array.from(
    fieldBox(label).querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(
      'input, textarea, select',
    ),
  ).filter((el) => !el.disabled && !(el as HTMLInputElement).readOnly)
}

/**
 * The contracts row carrying a given rate. Rows are located by the RATE rather than by
 * an index because the two contracts differ by title id only — a number an accountant
 * cannot point at — and the rate is what gate.md §3.2 asks a human to read off the row.
 */
function contractRow(rate: string): HTMLElement {
  const row = screen.queryAllByRole('row').find((candidate) => rowText(candidate).includes(rate))
  if (!row) {
    throw new Error(
      `E-2 shows no contract at ${rate} — the file is not reading GET /api/persons/{id}/contracts`,
    )
  }
  return row
}

/** The document row carrying a given name or kind label. */
function documentRow(label: string): HTMLElement {
  const row = screen.queryAllByRole('row').find((candidate) => rowText(candidate).includes(label))
  if (!row) throw new Error(`E-2 lists no document matching «${label}»`)
  return row
}

/**
 * The identifier row carrying a given chain value (`TB121`, `12`, the job number).
 *
 * Matched EXACTLY — a control whose value is that string, or an element whose own text is
 * that string — and never by substring, because the BioTime id `12` is a substring of the
 * badge `TB121` on the row above it. That is not a quirk of this fixture: A1's whole point
 * is that these are disjoint numbering spaces that look alike, and a lookup that answers
 * with the wrong chain is the bug the screen exists to make visible.
 */
function identifierRow(value: string): HTMLElement {
  const row = screen.queryAllByRole('row').find((candidate) => {
    const controls = Array.from(candidate.querySelectorAll('input, textarea, select'))
    if (controls.some((el) => controlText(el).trim() === value)) return true
    return Array.from(candidate.querySelectorAll('*')).some(
      (node) => (node.textContent ?? '').trim() === value,
    )
  })
  if (!row) {
    throw new Error(
      `E-2 shows no identifier «${value}» — the chains are not coming from ` +
        'GET /api/persons/{id}/identifiers',
    )
  }
  return row
}

/**
 * The kind a chain is presented AS — the selected option where the approved layout uses a
 * `Select`, the row's own text otherwise. Reading the selection rather than the row is the
 * difference between "the word appears somewhere in this row" and "this row is labelled
 * that": every option of the prototype's kind select is in the DOM of every row.
 */
function identifierKindShown(row: HTMLElement): string {
  const select = row.querySelector('select')
  if (select) return select.selectedOptions[0]?.textContent ?? select.value
  return row.textContent ?? ''
}

/** The control labelled `name`, whichever kind of control the layout used for it. */
function control(name: RegExp): HTMLElement | undefined {
  return screen.queryAllByLabelText(name)[0]
}

/**
 * Hand the page a file however it asks for one. A file picker if there is one, the upload
 * control otherwise, and a confirmation step if the approved layout adds one — so the
 * assertions below are about the REQUEST that leaves, not about the shape of the dialogue.
 *
 * The METADATA is filled in the same spirit. `kind` is passed because the form refuses to
 * submit without one, which is the point of the field: this screen used to send
 * `kind: 'other'` for every upload from a man's file, so the column that tells a passport
 * from a safety card said «أخرى» for all of them.
 */
function uploadDocument(
  file: File,
  meta: { kind?: string; title?: string; expires_on?: string } = {},
) {
  const picker = document.querySelector<HTMLInputElement>('input[type="file"]')
  if (picker) {
    Object.defineProperty(picker, 'files', {
      configurable: true,
      value: { 0: file, length: 1, item: (i: number) => (i === 0 ? file : null) },
    })
    fireEvent.change(picker)
  } else {
    const [opener] = screen.queryAllByRole('button', { name: /رفع وثيقة|إضافة وثيقة/ })
    if (opener) fireEvent.click(opener)
  }

  const kindField = control(/نوع الوثيقة/)
  if (kindField) fireEvent.change(kindField, { target: { value: meta.kind ?? 'certificate' } })
  if (meta.title !== undefined) {
    const titleField = control(/اسم الوثيقة/)
    if (titleField) fireEvent.change(titleField, { target: { value: meta.title } })
  }
  if (meta.expires_on !== undefined) {
    const expiryField = control(/تاريخ انتهاء|تنتهي في/)
    if (expiryField) fireEvent.change(expiryField, { target: { value: meta.expires_on } })
  }

  const [confirm] = screen.queryAllByRole('button', { name: /^(تأكيد|رفع)/ })
  if (confirm) fireEvent.click(confirm)
}

/** Save whatever section is open. The approved layout has one primary action, Ctrl+S. */
function save() {
  const [button] = screen.queryAllByRole('button', { name: /حفظ/ })
  if (button) fireEvent.click(button)
}

/** Wait until the man himself has arrived, so a test is not asserting on an empty frame. */
async function waitForPerson() {
  await waitFor(() =>
    expect(
      callsTo('GET', PERSON).length,
      'E-2 never asked for GET /api/persons/{id} — it is still reading the FEATURED constant',
    ).toBeGreaterThan(0),
  )
  await waitFor(() =>
    expect(
      screen.getAllByText(new RegExp(ATWIL_NAME)).length,
      'the person the route names is not on screen',
    ).toBeGreaterThan(0),
  )
}

// ── the man himself (spec §5, §2.7) ─────────────────────────────────────────

describe('the employee file comes from GET /api/persons/{id}', () => {
  it('asks for the man the route names and shows his name, job number and hire date', async () => {
    serveAsHr()
    mount()

    await waitFor(() =>
      expect(
        callsTo('GET', PERSON).length,
        'E-2 sent no GET /api/persons/{id} — it opened a file without reading one',
      ).toBeGreaterThan(0),
    )

    // Not decoration: the request IS the audit event (§2.7). A screen that renders a
    // man's file from a cached list row has shown person-identifying data with nothing
    // in `audit_event` to say who looked, which is the one thing §7.3 exists to prevent.
    await waitFor(() => expect(screen.getAllByText(new RegExp(ATWIL_NAME)).length).toBeGreaterThan(0))

    // The master job number is assigned once and never reused (§2.2); it is the number
    // the payroll sheets, the memos and F3 all key on, so it is on the page as a code.
    expect(pageText()).toContain(ATWIL_JOB_NUMBER)

    // FR-MIG-2 / case A10: `hire_date` is NOT NULL precisely because end of service
    // cannot be computed without it, and E-2 is where a human confirms it is right.
    expect(fieldText(/تاريخ التعيين/)).toMatch(/2026-05-01|01\/05\/2026/)
  })

  it('has no trace of the prototype fixture left in it', async () => {
    serveAsHr()
    mount()
    await waitForPerson()

    // حسن كامل المومني, job number 80010, exists only in `FEATURED`. CONVENTIONS §6 is
    // explicit that a wired screen DELETES its fake-data fallback rather than commenting
    // it out, and this is why: a file that falls back on an invented man when a request
    // fails puts one person's national id and insurance wage under another person's name.
    expect(
      screen.queryAllByText(FEATURED.name),
      'the prototype employee is still being rendered — the screen is reading FEATURED',
    ).toHaveLength(0)
    expect(pageText(), 'the prototype job number is still on the page').not.toContain(FEATURED.jobNo)
    if (FEATURED.nationalId) {
      expect(pageText()).not.toContain(FEATURED.nationalId)
    }
    // `INITIAL_DOCS`'s three invented rows and `FEATURED.iban` go the same way.
    expect(screen.queryAllByText('صورة شخصية حديثة')).toHaveLength(0)
    expect(pageText()).not.toContain(FEATURED.iban)
  })

  it('does not re-read the man every time the operator changes section', async () => {
    serveAsHr()
    mount()
    await waitForPerson()

    const afterLoad = callsTo('GET', PERSON).length

    // Each of these reads is an `audit_event(action = read, entity_type = person)` and
    // the gate COUNTS them (§5, "the number of read audit events produced by the manual
    // run"). Sections are tabs over one file, not five files: a `usePerson(id)` mounted
    // inside each panel would write an audit row every time somebody glanced at the
    // documents tab, and the trail would stop meaning "somebody opened this man's file".
    openTab('identifiers')
    await waitFor(() => expect(callsTo('GET', IDENTIFIERS).length).toBeGreaterThan(0))
    openTab('documents')
    await waitFor(() => expect(callsTo('GET', DOCUMENTS).length).toBeGreaterThan(0))
    openTab('basic')

    expect(
      callsTo('GET', PERSON).length,
      'moving between sections re-read the person — every one of those is an audit row nobody caused',
    ).toBe(afterLoad)
  })

  it('shows the API\'s Arabic refusal when the read is denied, and no fallback data', async () => {
    serve('GET', PERSON, { status: 403, body: PERMISSION_DENIED })
    mount()

    await waitFor(() =>
      expect(
        screen.queryAllByText(PERMISSION_DENIED.message_ar).length,
        'the 403 came back and the operator was told nothing',
      ).toBeGreaterThan(0),
    )

    // The dangerous failure is not the blank page, it is the friendly one: a file that
    // renders `FEATURED` when the API refuses shows a man's insurance wage and national
    // id to somebody the server just decided may not see them.
    expect(screen.queryAllByText(FEATURED.name)).toHaveLength(0)
    expect(pageText()).not.toContain(FEATURED.jobNo)
  })
})

// ── field visibility is the server's answer (PD-26, gate.md §3.2 and §3.10) ──

describe('masked and hidden fields', () => {
  it('shows the SS registered wage to HR as the exact string the server sent', async () => {
    serveAsHr()
    mount()
    await waitForPerson()
    openTab('compliance')

    // gate.md §3.2: *"the SS wage is visible for HR"*. `"600.0000"` is a NUMERIC(18,4)
    // string (INV-5); the prototype's `insuranceWage.toFixed(3)` renders `"410.785"`, and
    // a wired screen that keeps `toFixed` renders `"600.000"` — the same number at a
    // scale the column did not record it at.
    const wage = await waitFor(() => {
      const input = fieldBox(/راتب الاشتراك/).querySelector('input')
      if (!input) throw new Error('the wage is not offered to HR as an input')
      return input
    })
    expect(
      wage.value,
      'the wage was re-scaled through a float — three places where the column recorded four',
    ).toBe('600.0000')
    expect(fieldText(/رقم الضمان/)).toContain('SS-82401')
  })

  it('renders «•••» for the SS wage and the national id exactly as the API sent them', async () => {
    serveAsSupervisor()
    mount()
    await waitForPerson()

    // gate.md §3.2, second half: *"As a site supervisor the same file shows «•••» for the
    // SS wage and the national id"*. The value on the wire IS `'•••'` — one field, three
    // U+2022 bullets, no length hint — so the screen's whole job is to put it on the page
    // unchanged.
    await waitFor(() => expect(fieldText(/الرقم الوطني/)).toContain('•••'))
    openTab('compliance')
    await waitFor(() => expect(fieldText(/راتب الاشتراك/)).toContain('•••'))

    // Verbatim means verbatim. `A13Users.tsx` renders its own `•••.•••` for an amount the
    // signed-in role may not see, and a second dialect of "hidden" is how a reader learns
    // to read one of them as a number that happens to have three decimal places.
    expect(
      screen.queryAllByText('•••.•••'),
      'the screen invented its own mask instead of showing the server\'s',
    ).toHaveLength(0)
    expect(pageText()).not.toContain('***')

    // And the value itself is nowhere: the server never sent it, so nothing on this page
    // can be holding it.
    expect(pageText()).not.toContain(ATWIL_NATIONAL_ID)
    expect(pageText()).not.toContain('600.0000')
  })

  it('offers no way to edit a masked field, and never sends the sentinel back', async () => {
    serveAsSupervisor()
    mount()
    await waitForPerson()
    openTab('compliance')
    await waitFor(() => expect(fieldText(/راتب الاشتراك/)).toContain('•••'))

    // The un-masking path nobody designs on purpose: `<Input value="•••">`. It is
    // editable, it looks like the field it replaced, and saving the form writes the three
    // bullets into `person.ss_registered_wage` — the subscription wage replaced by the
    // mask that was standing in for it. DS-59's shape is the right one: a value you may
    // look at and not touch is disabled or `ReadOnly`, not an enabled text box.
    expect(
      editableControlsIn(/راتب الاشتراك/),
      'the masked wage sits in an editable control — the mask can be saved over the value',
    ).toHaveLength(0)

    save()

    // Belt and braces, because the guarantee is about the REQUEST and not the widget: no
    // body that leaves this page may carry the sentinel, however it got into one.
    for (const call of calls.filter((entry) => entry.method !== 'GET')) {
      expect(
        String(call.init.body ?? ''),
        `a ${call.method} to ${call.url} carries the masking sentinel back to the server`,
      ).not.toContain('•••')
    }
  })

  it('renders nothing at all for a hidden field, and never the word «undefined»', async () => {
    serveAsSupervisor()
    serve('GET', PERSON, { body: atwilHiddenNationalId })
    mount()
    await waitForPerson()

    // gate.md §3.10: with `person.national_id` set to *hidden* for site supervisors, the
    // key is ABSENT from the JSON. `row.national_id` is `undefined`, and the two ways a
    // React screen renders that are both wrong — `String(undefined)` puts the word
    // «undefined» where a national id belongs, and an unguarded `<Code>{value}</Code>`
    // renders an empty code chip that reads as a value too small to see.
    const identity = fieldText(/الرقم الوطني/)
    expect(identity, 'an absent key rendered as the word undefined').not.toContain('undefined')
    expect(identity).not.toContain('null')
    expect(identity).not.toContain('NaN')
    expect(pageText()).not.toContain('undefined')

    // And no mask either. PD-26 is deliberate about this: a hidden field is named
    // nowhere, `_masked` included, because «•••» would confirm the man has a national id
    // on file — which is exactly the fact the hidden setting is withholding.
    expect(
      identity,
      'a hidden field was rendered as masked — the page is claiming a value exists',
    ).not.toContain('•••')

    // The masked wage is still masked in the same response, so this is not a page that
    // simply failed to load: one field is withheld one way and one the other.
    openTab('compliance')
    await waitFor(() => expect(fieldText(/راتب الاشتراك/)).toContain('•••'))
  })

  it('lets HR type into a visible sensitive field, and saves what was typed', async () => {
    serveAsHr()
    serve('PUT', PERSON, { body: atwilForHr })
    mount()
    await waitForPerson()

    // The control used to be bound to the value the server SENT rather than to the form,
    // so every keystroke was stored and then drawn over — the box never changed, and a
    // man with no passport on file could never be given one.
    typeInto(/الرقم الوطني/, '9991234567')
    typeInto(/رقم الجواز/, 'N1234567')
    expect(fieldBox(/الرقم الوطني/).querySelector('input')?.value).toBe('9991234567')
    expect(fieldBox(/رقم الجواز/).querySelector('input')?.value).toBe('N1234567')

    save()
    const [put] = await waitFor(() => {
      const requests = callsTo('PUT', PERSON)
      if (requests.length === 0) throw new Error('the person edit was never sent')
      return requests
    })
    const body = JSON.parse(String(put?.init.body ?? '{}')) as Record<string, unknown>
    expect(body.national_id).toBe('9991234567')
    expect(body.passport_no).toBe('N1234567')
  })

  it('lets HR record the registered SS wage and the enrolment date (E2E-007, QA-157)', async () => {
    serveAsHr()
    serve('GET', PERSON, { body: { ...atwilForHr, ss_registered_wage: null, ss_enrolled_from: null } })
    serve('PUT', PERSON, { body: atwilForHr })
    mount()
    await waitForPerson()
    openTab('compliance')

    // E2E-007: an enrolled man with no pot halts every payroll run (`ss_pot_missing`), and
    // the file used to show the pot read-only — no screen could ever give him one.
    await waitFor(() => expect(pageText()).toContain('راتب الاشتراك غير مسجّل'))
    typeInto(/راتب الاشتراك/, '763.0000')
    typeInto(/تاريخ الاشتراك في الضمان/, '2026-05-01')
    expect(pageText()).not.toContain('راتب الاشتراك غير مسجّل')

    // QA-165: a change to what he is paid carries its reason, and Save waits for one.
    await waitFor(() => expect(pageText()).toContain('اذكر السبب'))
    save()
    expect(callsTo('PUT', PERSON), 'a pay-affecting edit left without a reason').toHaveLength(0)
    typeInto(/سبب التعديل/, 'كشف الضمان لشهر تموز')

    save()
    const [put] = await waitFor(() => {
      const requests = callsTo('PUT', PERSON)
      if (requests.length === 0) throw new Error('the person edit was never sent')
      return requests
    })
    const body = JSON.parse(String(put?.init.body ?? '{}')) as Record<string, unknown>
    expect(body.ss_registered_wage).toBe('763.0000')
    expect(body.ss_enrolled_from).toBe('2026-05-01')
    expect(body.reason).toBe('كشف الضمان لشهر تموز')
  })

  it('asks for no reason when nothing pay-affecting changed', async () => {
    serveAsHr()
    serve('PUT', PERSON, { body: atwilForHr })
    mount()
    await waitForPerson()
    typeInto(/الاسم الكامل \(بالإنجليزية\)/, 'Atwil Ali')
    expect(pageText()).not.toContain('اذكر السبب')
    save()
    const [put] = await waitFor(() => {
      const requests = callsTo('PUT', PERSON)
      if (requests.length === 0) throw new Error('the person edit was never sent')
      return requests
    })
    expect('reason' in (JSON.parse(String(put?.init.body ?? '{}')) as object)).toBe(false)
  })

  it('picks the nationality from the A-6 catalogue and saves its id', async () => {
    serveAsHr()
    serve('PUT', PERSON, { body: atwilForHr })
    mount()
    await waitForPerson()

    // The file used to have no nationality control at all, so FR-EMP-6's field could
    // only ever be set by an import.
    const picker = await waitFor(() => {
      const select = fieldBox(/^\s*الجنسية/).querySelector('select')
      if (!select || select.options.length < 3) throw new Error('the nationality list is still empty')
      return select
    })
    expect(picker.value, 'the saved nationality is not the one shown').toBe('01NATIONALITY000000000JOR')

    fireEvent.change(picker, { target: { value: '01NATIONALITY000000000EGY' } })
    save()

    const [put] = await waitFor(() => {
      const requests = callsTo('PUT', PERSON)
      if (requests.length === 0) throw new Error('the person edit was never sent')
      return requests
    })
    const body = JSON.parse(String(put?.init.body ?? '{}')) as Record<string, unknown>
    expect(body.nationality_id).toBe('01NATIONALITY000000000EGY')
  })
})

// ── the two contracts (gate.md §3.2, PD-10, PD-33, INV-5, INV-9) ────────────
//
// These four look for the contracts on the section the file OPENS on, and that is a
// requirement rather than a convenience: gate.md §3.2 has a human open عتويل's file and
// read two rates off it. A posting a reader has to go hunting for through a tab rail is
// how a man's second contract stayed invisible in the source sheets for a year.

describe('the contracts on the file', () => {
  it('lists both live contracts with their rates as the exact strings the API sent', async () => {
    serveAsHr()
    mount()
    await waitForPerson()

    // gate.md §3.2's first clause, and case A2 (س53): عتويل holds two live contracts at
    // 1.2500 and 2.2500 hourly. The source sheet said 2.25 for both, and only the dated
    // rows can say which rate applied when — so the file has to show BOTH, distinctly.
    const cheaper = await waitFor(() => contractRow('1.2500'))
    const dearer = contractRow('2.2500')
    expect(cheaper).not.toBe(dearer)

    // DS-11 / DS-51: numbers stay monospace and LTR-isolated inside the Arabic page.
    // `.num` is what carries that, whether it lands on the span or on the numeric cell.
    const [rate] = within(cheaper).getAllByText('1.2500')
    expect(rate?.closest('.num'), 'the rate is not rendering through .num').toBeTruthy()

    // A round trip through `Number()` and the app's three-decimal `fmtMoney` renders
    // "1.250"; through `toFixed(2)` it renders "1.25". Both look like a rate. Neither is
    // the one the contract records, and the fourth place is where an hourly rate times a
    // shutdown month's hours stops reconciling.
    expect(screen.queryAllByText('1.25'), 'the rate was reformatted as a float').toHaveLength(0)
    expect(screen.queryAllByText('1.250')).toHaveLength(0)
    expect(screen.queryAllByText('2.25')).toHaveLength(0)
  })

  it('states the row count the server declared for the contracts, not the rows on screen', async () => {
    serveAsHr()
    mount()
    await waitForPerson()
    await waitFor(() => contractRow('1.2500'))

    // INV-9. `PersonContractController.forPerson` sends `{rows, total_row_count, totals}`
    // like every other list, and the count is the server's over the whole filtered set.
    // Reading it off the envelope rather than off `rows.length` matters the day §2.7's
    // scope predicate hides one of a man's postings from the reader: the footer must still
    // state the number the server counted. Both count phrasings in the design system —
    // `RowCount`'s «محسوب عن N …» and `DataTable`'s «الإجمالي عن N …» — are primitives
    // this task may not edit, so one of them has to be fed the server's number.
    expect(pageText(), 'the contracts card declares no row count').toMatch(
      /(محسوب عن|الإجمالي عن) 2/,
    )
  })

  it('shows each contract\'s tags on that contract, never merged onto the man', async () => {
    serveAsHr()
    mount()
    await waitForPerson()

    // PD-10 and PD-33, third meeting §5.4: the PRD's `person.tags[]` column was
    // deliberately not created, and `tags` on the contract row is joined from
    // `tag_membership(subject_kind = 'contract')` at query time. «وردية ليلية» is true of
    // ONE of عتويل's two postings; a header chip that unions both sets tells the rules
    // engine — and the reader — that the day posting is a night shift too.
    const night = await waitFor(() => contractRow('1.2500'))
    expect(within(night).getByText('وردية ليلية')).toBeTruthy()

    const day = contractRow('2.2500')
    expect(
      within(day).queryAllByText('وردية ليلية'),
      'a tag from the other contract is showing on this one',
    ).toHaveLength(0)
    expect(within(day).getByText('سكن مؤمن')).toBeTruthy()
    expect(within(night).queryAllByText('سكن مؤمن')).toHaveLength(0)

    // And the prototype's header chips are gone with the rest of `FEATURED`. `PersonRow`
    // carries no `tags` field at all — the API has nothing to say about this man's own
    // memberships — so «دائم» and «يوجد بصمة» on the person can only be the fixture
    // talking. (Person-level tags remain legal for person-only tag kinds, spec §1.2;
    // these two are not what the server sent about عتويل.)
    for (const tag of FEATURED.tags.filter((name) => !CONTRACT_TAG_NAMES.includes(name))) {
      expect(
        screen.queryAllByText(tag),
        `«${tag}» is still being shown on the man rather than on a contract`,
      ).toHaveLength(0)
    }
  })

  it('renders a masked rate as «•••» rather than dropping the contract', async () => {
    serveAsSupervisor()
    mount()
    await waitForPerson()

    // `employment_contract.pay_rate` has its own visibility row (spec §2.5): visible to
    // hr and payroll, masked for the supervisory roles. A supervisor still needs to see
    // that the man holds two postings — the failure to avoid is a rate column that goes
    // blank and takes the row with it, because a screen that hides a contract it cannot
    // price has told a site supervisor his man works one job.
    await waitFor(() =>
      expect(
        screen.queryAllByRole('row').length,
        'the contracts table is not on screen at all',
      ).toBeGreaterThan(1),
    )
    expect(
      screen.queryAllByText('•••').length,
      'the masked rates are not on screen at all',
    ).toBeGreaterThan(0)
    expect(pageText(), 'a masked rate leaked its value').not.toContain('1.2500')

    // Both postings are still listed and still counted.
    expect(pageText()).toMatch(/(محسوب عن|الإجمالي عن) 2/)
  })
})

// ── the identifier chains (case A1, FR-EMP-1) ───────────────────────────────

describe('the identifier chains', () => {
  it('renders one row per chain per period from the bare array the endpoint returns', async () => {
    serveAsHr()
    mount()
    await waitForPerson()
    openTab('identifiers')

    await waitFor(() =>
      expect(
        callsTo('GET', IDENTIFIERS).length,
        'E-2 never asked for the identifiers — the chains come from FEATURED.badges',
      ).toBeGreaterThan(0),
    )

    // `PersonController.listIdentifiers` returns `PersonIdentifierRow[]` — a BARE ARRAY,
    // not `{rows, total_row_count, totals}`. A client that reaches for `.rows` on it gets
    // `undefined` and renders an empty table over a man who has three live chains.
    const badge = await waitFor(() => identifierRow('TB121'))
    expect(identifierRow('12')).not.toBe(badge)
    expect(identifierRow(ATWIL_JOB_NUMBER)).toBeTruthy()

    // A1: uniqueness holds only within `(kind, scope, period)`, so the scope is part of
    // the identity of the row and not a decoration — TB121 means nothing without the
    // device it was read on.
    expect(rowText(badge), 'the badge is shown without the device it is scoped to').toContain(
      'CEM-DEV-01',
    )

    // INV-9 again, for the card the prototype counts with `identifiers.length`.
    expect(pageText(), 'the identifiers card counts something other than the API rows').toMatch(
      /(محسوب عن|الإجمالي عن) 3/,
    )
  })

  it('shows no expiry for an open-ended chain rather than inventing one', async () => {
    serveAsHr()
    mount()
    await waitForPerson()
    openTab('identifiers')

    const live = await waitFor(() => identifierRow('12'))

    // `valid_to: null` means the chain is still live. `fmtDate` throws on null and coerces
    // a `new Date(null)` to 01/01/1970, so a screen that hands it through either takes the
    // page down or prints a date this badge stopped being valid on — and a badge with a
    // past expiry is one `resolve()` will not match, which is a quarantined punch a human
    // then has to explain.
    expect(rowText(live)).not.toContain('1970')
    expect(
      rowText(live),
      'an open-ended identifier was given an expiry date',
    ).not.toMatch(/1970-01-01|01\/01\/1970/)

    // The badge that DID close says so — a closed window is a fact and an open one is a
    // different fact, and a blank cell in both reads as missing data in both.
    expect(rowText(identifierRow('TB121'))).toMatch(/2026-07-01|01\/07\/2026/)
  })
})

// ── the disbursement profile (FR-EMP-9, spec §4) ────────────────────────────

describe('the disbursement channel', () => {
  it('renders the channel and the IBAN the server sent', async () => {
    serveAsHr()
    mount()
    await waitForPerson()
    openTab('disbursement')

    await waitFor(() =>
      expect(
        callsTo('GET', DISBURSEMENT).length,
        'E-2 never asked for the disbursement profile',
      ).toBeGreaterThan(0),
    )

    // The IBAN is a Latin code and renders monospace LTR (DS-51) — the one string on this
    // page a human retypes into a bank portal, so a digit reordered by RTL flow is a
    // payment to somebody else.
    await waitFor(() =>
      expect(pageText(), 'the IBAN on file is not on screen').toContain(
        'JO94CBJO0010000000000131000302',
      ),
    )
    expect(pageText()).not.toContain(FEATURED.iban)
  })

  it('renders a masked IBAN as «•••» and leaves the account unreadable', async () => {
    serveAsSupervisor()
    mount()
    await waitForPerson()
    openTab('disbursement')

    // `person_disbursement_profile.iban` and `.wallet_phone` are masked for the
    // supervisory roles (spec §2.5). Masking is a SERVER concern that the UI reflects and
    // never implements — so the assertion is that the page shows what arrived and holds
    // nothing else.
    await waitFor(() =>
      expect(
        screen.queryAllByText('•••').length,
        'the masked IBAN is not on screen at all',
      ).toBeGreaterThan(0),
    )
    expect(pageText(), 'the masked IBAN leaked').not.toContain('JO94CBJO0010000000000131000302')
  })

  it('treats a man with no channel yet as an empty state, not as an error or «undefined»', async () => {
    serveAsHr()
    serve('GET', DISBURSEMENT, { body: null })
    mount()
    await waitForPerson()
    openTab('disbursement')

    await waitFor(() => expect(callsTo('GET', DISBURSEMENT).length).toBeGreaterThan(0))

    // `DisbursementController.get` answers `null` and deliberately not a 404: a man
    // mobilized this morning has no channel yet, and that is a real state of a real file.
    // The two failures it invites are rendering the word «undefined» into the IBAN field,
    // and showing an error that says the man does not exist.
    expect(pageText(), 'a null profile rendered as undefined').not.toContain('undefined')
    expect(pageText()).not.toContain('null')
    expect(screen.queryAllByText(PERMISSION_DENIED.message_ar)).toHaveLength(0)
    // The prototype's `FEATURED.channel` («حوالة بنكية») must not stand in for the
    // absent profile either.
    expect(pageText()).not.toContain(FEATURED.iban)
  })

  it('saves a channel change as a dated successor, with an Idempotency-Key', async () => {
    serveAsHr()
    serve('PUT', DISBURSEMENT, { body: { ...disbursementForHr, valid_from: '2026-09-01' } })
    mount()
    await waitForPerson()
    openTab('disbursement')
    await waitFor(() => expect(callsTo('GET', DISBURSEMENT).length).toBeGreaterThan(0))

    // Edited through the field's own label rather than «the first combobox on the page»,
    // which is the account-status select in the summary card above the sections — a
    // control that has nothing to do with how the man is paid.
    typeInto(/الآيبان|IBAN/, 'JO94CBJO0010000000000131000399')
    save()

    const [put] = await waitFor(() => {
      const requests = callsTo('PUT', DISBURSEMENT)
      if (requests.length === 0) throw new Error('the disbursement change was never sent')
      return requests
    })

    // CONVENTIONS §4: a double-click on a slow connection must not produce two profile
    // rows to reconcile. The client adds the key; a mutation that bypasses it does not.
    expect(headerOf(put?.init ?? {}, 'Idempotency-Key')).toBeTruthy()

    const body = JSON.parse(String(put?.init.body ?? '{}')) as Record<string, unknown>

    // `PUT /persons/{id}/disbursement` creates a SUCCESSOR from `valid_from`, closing the
    // predecessor at that same date so `[from, to)` leaves zero overlapping days — which
    // is how phase 5 can read the profile that was live on a settlement date. Without
    // `valid_from` the change has no date, and a channel change with no date is an edit
    // of history.
    expect(typeof body.valid_from, 'the successor carries no valid_from').toBe('string')
    // And no `valid_to`: `upsertDisbursementProfileSchema` has no such field, because an
    // operator who could set one could also leave a gap — and a gap is a settlement with
    // no payment channel.
    expect(body, 'the payload sets valid_to; the schema has no such field').not.toHaveProperty(
      'valid_to',
    )
  })
})

// ── the bank and the house are CHOSEN, never typed (§7-7, 0611) ─────────────
//
// The corpus's payment column holds twelve spellings of three banks mixed in with two
// payment STATUSES, and «موقف للمخالصة» turns up in the IBAN column as well
// (`FR-PAY-17`(a)). The remediation is one line — «free-text bank names replaced by a
// bank lookup» — and it is worth nothing if the screen that writes the profile still
// offers a text box. These four assert the screen's half of it: the two coordinates that
// decide where money lands are picked from a catalogue, and the two that are DERIVED
// from the picked row (the BIC, the house's name) are shown and never sent.

describe('the bank and the exchange house come from the reference lists', () => {
  /** The `<select>` inside the field whose label matches. */
  function selectIn(label: RegExp): HTMLSelectElement {
    const [select] = Array.from(fieldBox(label).querySelectorAll<HTMLSelectElement>('select'))
    if (!select) throw new Error(`the field ${label} offers no list to choose from`)
    return select
  }

  async function openDisbursement() {
    mount()
    await waitForPerson()
    openTab('disbursement')
    await waitFor(() => expect(callsTo('GET', DISBURSEMENT).length).toBeGreaterThan(0))
  }

  it('names the missing bank and IBAN in Arabic before submitting, then saves after correction', async () => {
    serveAsHr()
    serve('GET', DISBURSEMENT, { body: { ...disbursementForHr, channel: 'cash', bank_id: null, iban: null } })
    serve('PUT', DISBURSEMENT, { body: disbursementForHr })
    await openDisbursement()
    fireEvent.change(screen.getByTestId(TESTIDS.e2.channel), { target: { value: 'bank' } })
    save()

    expect(await screen.findByText('البنك — اختر بنكاً صالحاً من القائمة')).toBeTruthy()
    expect(screen.getByText('رقم الآيبان — أدخل رقم آيبان صالحاً')).toBeTruthy()
    expect(callsTo('PUT', DISBURSEMENT)).toHaveLength(0)

    fireEvent.change(screen.getByTestId(TESTIDS.e2.bank), { target: { value: BANK_AHLI } })
    fireEvent.change(screen.getByTestId(TESTIDS.e2.iban), { target: { value: disbursementForHr.iban } })
    save()
    await waitFor(() => expect(callsTo('PUT', DISBURSEMENT)).toHaveLength(1))
    expect(screen.queryByText('رقم الآيبان — أدخل رقم آيبان صالحاً')).toBeNull()
  })

  it('rejects an invalid IBAN locally and names the field in Arabic', async () => {
    serveAsHr()
    await openDisbursement()
    fireEvent.change(screen.getByTestId(TESTIDS.e2.iban), { target: { value: 'invalid' } })
    save()
    expect(await screen.findByText('رقم الآيبان — أدخل رقم آيبان صالحاً')).toBeTruthy()
    expect(callsTo('PUT', DISBURSEMENT)).toHaveLength(0)
  })

  it('maps the server validation paths to Arabic fields without exposing paths or English messages', async () => {
    serveAsHr()
    serve('PUT', DISBURSEMENT, { status: 422, body: {
      code: 'ValidationFailed', message_ar: 'فشل التحقق من صحة الطلب', message_en: 'Validation failed',
      details: { fields: [
        { path: 'bank_id', message_en: 'Invalid bank' },
        { path: 'iban', message_en: 'Invalid IBAN' },
      ] },
    } })
    await openDisbursement()
    save()
    expect(await screen.findByText('البنك — اختر بنكاً صالحاً من القائمة')).toBeTruthy()
    expect(screen.getByText('رقم الآيبان — أدخل رقم آيبان صالحاً')).toBeTruthy()
    expect(callsTo('PUT', DISBURSEMENT)).toHaveLength(1)
    expect(screen.queryByText(/bank_id|Invalid bank|Invalid IBAN/)).toBeNull()
  })

  it('retains the server Arabic refusal when no field details are supplied', async () => {
    serveAsHr()
    serve('PUT', DISBURSEMENT, { status: 409, body: {
      code: 'Conflict', message_ar: 'تعذّر حفظ قناة الصرف بسبب تعديل متزامن', message_en: 'Conflict',
    } })
    await openDisbursement()
    save()
    expect(await screen.findByText('تعذّر حفظ قناة الصرف بسبب تعديل متزامن')).toBeTruthy()
  })

  it('offers the banks the catalogue holds, and saves the chosen one as bank_id', async () => {
    serveAsHr()
    serve('PUT', DISBURSEMENT, { body: { ...disbursementForHr, valid_from: '2026-09-01' } })
    await openDisbursement()

    await waitFor(() =>
      expect(
        callsTo('GET', BANKS).length,
        'E-2 never read GET /api/lookups/banks — the bank is still free text or hard-coded',
      ).toBeGreaterThan(0),
    )

    const bank = await waitFor(() => {
      const select = selectIn(/^\s*البنك/)
      if (select.options.length < 2) throw new Error('the bank list is still empty')
      return select
    })
    expect(
      Array.from(bank.options).map((option) => option.textContent?.trim()),
      'the bank list is not the catalogue the server sent',
    ).toContain('البنك الأهلي الأردني')

    fireEvent.change(bank, { target: { value: BANK_AHLI } })
    save()

    const [put] = await waitFor(() => {
      const requests = callsTo('PUT', DISBURSEMENT)
      if (requests.length === 0) throw new Error('the bank transfer was never sent')
      return requests
    })
    const body = JSON.parse(String(put?.init.body ?? '{}')) as Record<string, unknown>

    // The save that used to fail: the screen had no bank picker at all, so `bank_id` was
    // whatever the loaded row carried — `null` for a man with no channel yet — and every
    // bank transfer came back 422 on a field the form did not contain.
    expect(body.bank_id, 'the chosen bank did not reach the payload').toBe(BANK_AHLI)
    expect(body.channel).toBe('bank')
  })

  it('derives the SWIFT from the chosen bank, shows it, and never sends it', async () => {
    serveAsHr()
    serve('PUT', DISBURSEMENT, { body: { ...disbursementForHr, valid_from: '2026-09-01' } })
    await openDisbursement()

    const bank = await waitFor(() => {
      const select = selectIn(/^\s*البنك/)
      if (select.options.length < 2) throw new Error('the bank list is still empty')
      return select
    })
    fireEvent.change(bank, { target: { value: BANK_AHLI } })

    // The catalogue's BIC for the bank chosen NOW — not `CBJOJOAX`, which is the one the
    // last save stored against whichever bank was chosen then.
    await waitFor(() =>
      expect(fieldText(/سويفت|SWIFT/), 'the BIC shown is not the chosen bank\'s').toContain(
        'JONBJOAX',
      ),
    )

    // And nothing to type it into. An input here could only offer to disagree with the
    // catalogue, which is what L8's NBSP-polluted SWIFT codes are.
    expect(
      editableControlsIn(/سويفت|SWIFT/),
      'the SWIFT is editable — it is derived from the bank row, not typed',
    ).toHaveLength(0)

    save()
    const [put] = await waitFor(() => {
      const requests = callsTo('PUT', DISBURSEMENT)
      if (requests.length === 0) throw new Error('the bank transfer was never sent')
      return requests
    })
    const body = JSON.parse(String(put?.init.body ?? '{}')) as Record<string, unknown>
    expect(body, 'the payload carries a SWIFT; the server derives it').not.toHaveProperty('swift')
  })

  it('says so when the chosen bank has no BIC, rather than showing an empty box', async () => {
    serveAsHr()
    await openDisbursement()

    const bank = await waitFor(() => {
      const select = selectIn(/^\s*البنك/)
      if (select.options.length < 2) throw new Error('the bank list is still empty')
      return select
    })
    fireEvent.change(bank, { target: { value: BANK_NOBIC } })

    // `bank.swift` is nullable and phase 5's `bankChannelDataSchema` marks it nullish:
    // a bank paid by IBAN alone is an ordinary row, not a half-filled form.
    await waitFor(() => expect(fieldText(/سويفت|SWIFT/)).toMatch(/الآيبان|لا يحمل/))
    expect(fieldText(/سويفت|SWIFT/)).not.toContain('JONBJOAX')
  })

  it('says the saved bank was archived, rather than showing an empty picker', async () => {
    // INV-10 / PD-43: archiving a bank keeps every existing profile resolving and stops
    // the bank being OFFERED. The row is therefore not in the default list, and a select
    // bound to it reads empty on a file that plainly has a bank — which an operator can
    // only read as "nothing is recorded". `assertReferenceable` would refuse the id on
    // the next save anyway, so the screen has to say which of the two states this is.
    serveAsHr()
    serve('GET', BANKS, { body: listOf(banksCatalogue.filter((bank) => bank.id !== BANK_AHLI)) })
    await openDisbursement()

    await waitFor(() => expect(callsTo('GET', BANKS).length).toBeGreaterThan(0))
    await waitFor(() =>
      expect(fieldText(/^\s*البنك/), 'the archived bank is shown as an empty choice').toMatch(
        /أُرشف/,
      ),
    )
  })

  it('picks the exchange house from the catalogue and sends its id, not its name', async () => {
    serveAsHr()
    serve('PUT', DISBURSEMENT, {
      body: { ...disbursementForHr, channel: 'exchange_house', valid_from: '2026-09-01' },
    })
    await openDisbursement()

    const channel = await waitFor(() => selectIn(/قناة الصرف المعتمدة/))
    fireEvent.change(channel, { target: { value: 'exchange_house' } })

    await waitFor(() =>
      expect(
        callsTo('GET', EXCHANGE_HOUSES).length,
        'E-2 never read GET /api/lookups/exchange-houses — the house is still free text',
      ).toBeGreaterThan(0),
    )

    const house = await waitFor(() => {
      const select = selectIn(/شركة الصرافة/)
      if (select.options.length < 2) throw new Error('the exchange-house list is still empty')
      return select
    })
    expect(Array.from(house.options).map((option) => option.textContent?.trim())).toContain(
      'العلاونة للصرافة',
    )

    fireEvent.change(house, { target: { value: HOUSE_ALAWNEH } })
    save()

    const [put] = await waitFor(() => {
      const requests = callsTo('PUT', DISBURSEMENT)
      if (requests.length === 0) throw new Error('the exchange-house transfer was never sent')
      return requests
    })
    const body = JSON.parse(String(put?.init.body ?? '{}')) as Record<string, unknown>

    // I6: 141,220 JOD left through this channel with no coordinates at all. A name in a
    // text box is how that column got there; an id is what can be archived and counted.
    expect(body.exchange_house_id, 'the chosen house did not reach the payload').toBe(HOUSE_ALAWNEH)
    expect(body, 'the payload carries the house NAME; the server derives it').not.toHaveProperty(
      'exchange_house',
    )
  })
})

// ── the documents (FR-EMP-8, spec §4, §7) ───────────────────────────────────

describe('the documents', () => {
  it('lists what the ObjectStore holds and states how many, not three invented rows', async () => {
    serveAsHr()
    mount()
    await waitForPerson()
    openTab('documents')

    await waitFor(() =>
      expect(
        callsTo('GET', DOCUMENTS).length,
        'E-2 never asked for the documents — the card is rendering INITIAL_DOCS',
      ).toBeGreaterThan(0),
    )

    // Two documents on file, and the prototype's card says three. `person_document` stores
    // the ObjectStore key and never the bytes (§7); what a reader needs off the row is the
    // kind, the date it arrived and whether a human has verified it.
    await waitFor(() => expect(pageText()).toMatch(/(محسوب عن|الإجمالي عن) 2/))
    expect(pageText(), 'the invented document rows are still on screen').not.toContain(
      'صورة شخصية حديثة',
    )

    // The storage key is internal — it names a path on a volume, and putting it in front
    // of an HR clerk offers nothing and describes the file layout to anyone reading over
    // her shoulder.
    expect(pageText()).not.toContain('person/01PERSON000000000000ATWIL/id-scan.jpg')
  })

  it('uploads multipart to POST /persons/{id}/documents and re-reads the list', async () => {
    serveAsHr()
    const uploaded: PersonDocument = {
      id: '01DOCUMENT00000000ATWIL03',
      person_id: ATWIL,
      kind: 'certificate',
      title: 'شهادة السلامة العامة',
      object_key: 'person/01PERSON000000000000ATWIL/safety-certificate.pdf',
      content_type: 'application/pdf',
      uploaded_by: HR,
      uploaded_at: '2026-09-03T10:00:00.000Z',
      verified_by: null,
      verified_at: null,
      ocr_fields: null,
      expires_on: null,
      archived_at: null,
    }
    serve('POST', DOCUMENTS, { body: uploaded })
    mount()
    await waitForPerson()
    openTab('documents')
    await waitFor(() => expect(callsTo('GET', DOCUMENTS).length).toBeGreaterThan(0))

    const readsBefore = callsTo('GET', DOCUMENTS).length
    uploadDocument(new File(['scan'], 'safety-certificate.pdf', { type: 'application/pdf' }))

    const [post] = await waitFor(() => {
      const requests = callsTo('POST', DOCUMENTS)
      if (requests.length === 0) {
        throw new Error('the upload control sent nothing — it is still pushing a local row')
      }
      return requests
    })

    // The endpoint is multipart because the bytes go to the ObjectStore and the metadata
    // to `person_document` in one call (`FileInterceptor('file')`). A JSON body cannot
    // carry the file, and a base64 field in one would put a 10 MB scan through the
    // database connection the row is written on.
    expect(
      post?.init.body instanceof FormData,
      'the upload was sent as JSON — the file never left the browser',
    ).toBe(true)
    expect(headerOf(post?.init ?? {}, 'Idempotency-Key')).toBeTruthy()

    // The list is the server's, so the mutation invalidates it rather than splicing the
    // response into local state — otherwise the file on screen and the file on the volume
    // drift the moment anybody else uploads to the same man.
    await waitFor(() =>
      expect(
        callsTo('GET', DOCUMENTS).length,
        'the document list was not re-read after the upload',
      ).toBeGreaterThan(readsBefore),
    )
  })

  it('files the document under the type and the name the operator chose', async () => {
    serveAsHr()
    serve('POST', DOCUMENTS, { body: { ...documentsForAtwil[0], id: '01DOCUMENT00000000ATWIL04' } })
    mount()
    await waitForPerson()
    openTab('documents')
    await waitFor(() => expect(callsTo('GET', DOCUMENTS).length).toBeGreaterThan(0))

    uploadDocument(new File(['scan'], 'IMG_20260921_113044.jpg', { type: 'image/jpeg' }), {
      kind: 'id_passport',
      title: 'جواز السفر ٢٠٣١',
      expires_on: '2031-05-01',
    })

    const [post] = await waitFor(() => {
      const requests = callsTo('POST', DOCUMENTS)
      if (requests.length === 0) throw new Error('the upload form sent nothing')
      return requests
    })
    const form = post?.init.body as FormData

    // The three fields the table already shows, collected where the row is created. This
    // screen used to send `kind: 'other'` for every upload no matter what the file was —
    // a drawer labelled «أخرى» with the passports, the birth certificates and the safety
    // cards all in it, and no way to tell them apart short of opening the bytes.
    expect(form.get('kind'), 'the upload is still hard-coded to «other»').toBe('id_passport')
    expect(form.get('title')).toBe('جواز السفر ٢٠٣١')
    expect(form.get('expires_on')).toBe('2031-05-01')
    expect(form.get('file')).toBeInstanceOf(File)
  })

  it('refuses to upload until a type is chosen, and offers every type in the reference set', async () => {
    serveAsHr()
    mount()
    await waitForPerson()
    openTab('documents')
    await waitFor(() => expect(callsTo('GET', DOCUMENTS).length).toBeGreaterThan(0))

    const kindField = control(/نوع الوثيقة/)
    expect(kindField, 'there is nowhere to choose the document type').toBeTruthy()

    // Every kind `DOCUMENT_KINDS` closes over, in Arabic — the reference set the API
    // already holds, not a second list invented for this form.
    const options = Array.from((kindField as HTMLSelectElement).options).map((o) => o.textContent)
    for (const label of ['هوية / جواز', 'صورة شخصية', 'شهادة ميلاد', 'شهادة مهنية', 'نسخة العقد', 'أخرى']) {
      expect(options, `«${label}» is missing from the document type list`).toContain(label)
    }
    // Nothing is preselected: a default answers the question wrongly and never asks it.
    expect((kindField as HTMLSelectElement).value).toBe('')

    const picker = document.querySelector<HTMLInputElement>('input[type="file"]')
    Object.defineProperty(picker, 'files', {
      configurable: true,
      value: { 0: new File(['x'], 'x.pdf', { type: 'application/pdf' }), length: 1, item: () => null },
    })
    fireEvent.change(picker as HTMLInputElement)
    const [confirm] = screen.queryAllByRole('button', { name: /^رفع/ })
    fireEvent.click(confirm as HTMLElement)

    expect(
      callsTo('POST', DOCUMENTS).length,
      'a file with no type was filed anyway — which is how everything becomes «أخرى»',
    ).toBe(0)
  })

  it('shows the name on the row, and a dash where nobody typed one', async () => {
    serveAsHr()
    mount()
    await waitForPerson()
    openTab('documents')
    await waitFor(() => expect(callsTo('GET', DOCUMENTS).length).toBeGreaterThan(0))

    await waitFor(() => expect(pageText()).toContain('جواز السفر ٢٠٣١'))
    // The contract scan predates the column. The kind is not reprinted in its place: two
    // columns saying «نسخة العقد» reads as a defect, and a dash is the honest answer.
    const row = await waitFor(() => documentRow('نسخة العقد'))
    expect(rowText(row)).toContain('—')
  })

  it('downloads the bytes from GET /documents/{id}/content under the name the server gives', async () => {
    serveAsHr()
    serve('GET', DOCUMENT_CONTENT, {
      body: 'JPEG-BYTES',
      headers: {
        'content-type': 'image/jpeg',
        'content-disposition': `attachment; filename="passport.jpg"; filename*=UTF-8''${encodeURIComponent('جواز السفر ٢٠٣١.jpg')}`,
      },
    })
    mount()
    await waitForPerson()
    openTab('documents')
    await waitFor(() => expect(callsTo('GET', DOCUMENTS).length).toBeGreaterThan(0))

    const row = await waitFor(() => documentRow('جواز السفر ٢٠٣١'))
    const [action] = within(row).queryAllByRole('button', { name: /تنزيل/ })
    expect(
      action,
      'the row lists an uploaded document and offers no way to open it — which was the state of this screen',
    ).toBeTruthy()
    fireEvent.click(action as HTMLElement)

    const [request] = await waitFor(() => {
      const requests = callsTo('GET', DOCUMENT_CONTENT)
      if (requests.length === 0) throw new Error('the download control asked the server for nothing')
      return requests
    })
    // The document's own id, not the storage key: the key names a path on a volume and is
    // never in front of the operator (asserted above), so it cannot be what a click sends.
    expect(request?.url).toContain(`/api/documents/${DOC_ID_SCAN}/content`)
    expect(request?.init.credentials, 'the session cookie was not sent with the download').toBe('include')

    // Saved under the RESPONSE's name. The server is the only party that can see both
    // candidates — the title a human typed and the file name the browser sent at upload —
    // so the screen does not guess between them.
    await waitFor(() => expect(saved).toHaveLength(1))
    expect(saved[0]).toBe('جواز السفر ٢٠٣١.jpg')
    // The bytes reached the browser as the type the STORE recorded, not as the JSON every
    // other route on this screen answers with.
    expect(savedTypes[0]).toBe('image/jpeg')
  })

  it('shows the refusal when the download is not allowed, and saves nothing', async () => {
    serveAsHr()
    serve('GET', DOCUMENT_CONTENT, { status: 403, body: PERMISSION_DENIED })
    mount()
    await waitForPerson()
    openTab('documents')
    await waitFor(() => expect(callsTo('GET', DOCUMENTS).length).toBeGreaterThan(0))

    const row = await waitFor(() => documentRow('جواز السفر ٢٠٣١'))
    fireEvent.click(within(row).queryAllByRole('button', { name: /تنزيل/ })[0] as HTMLElement)

    // The refusal arrives as the one error envelope and is rendered as Arabic prose. A
    // link to the same route would have opened the envelope's JSON in a browser tab.
    await waitFor(() => expect(pageText()).toContain(PERMISSION_DENIED.message_ar))
    expect(saved, 'a refused download still handed the browser a file').toHaveLength(0)
  })

  it('offers no upload form to a reader who may not upload', async () => {
    serveAsHr()
    serve('GET', ME, {
      body: {
        ...ME_HR,
        roles: ['internal_auditor'],
        // `matrix.ts`: the auditor reads documents and uploads none.
        permissions: ['identity.person.read', 'identity.document.read'],
      },
    })
    mount()
    await waitForPerson()
    openTab('documents')
    await waitFor(() => expect(callsTo('GET', DOCUMENTS).length).toBeGreaterThan(0))

    expect(
      screen.queryAllByRole('button', { name: /^رفع/ }),
      'the upload control is offered to an account whose every upload would be a 403',
    ).toHaveLength(0)
    // The list — and the download on each row — is his to read, and stays.
    await waitFor(() => expect(pageText()).toContain('جواز السفر ٢٠٣١'))
    expect(screen.queryAllByRole('button', { name: /تنزيل/ }).length).toBeGreaterThan(0)
  })
})

// ── the API's vocabulary is not the reader's (DS-50, §6.0(4)) ───────────────

describe('closed sets render as Arabic', () => {
  it('never puts an API enum in front of an Arabic reader', async () => {
    serveAsHr()
    mount()
    await waitForPerson()

    // Every closed set in `packages/contracts` is English at rest — `hourly`,
    // `biotime_id`, `client_badge`, `id_passport`, `bank`, `active`. None of them is a
    // word a payroll clerk in Amman reads, and none of them may reach the page. This is
    // the same rule A-9's spec asserts for rule-set statuses; it is asserted per screen
    // because each screen renders a different set.
    // `pay_rate_kind` is the denomination of the rate beside it: 1.2500 what, per what.
    // A rate with no unit is the ambiguity case A2 is about, printed.
    const rate = await waitFor(() => contractRow('1.2500'))
    expect(rowText(rate), 'the rate is shown without its denomination').toMatch(/ساعة/)

    openTab('identifiers')
    const badge = await waitFor(() => identifierRow('TB121'))

    // The chain is labelled by what its kind MEANS, in the vocabulary the approved layout
    // already uses («بطاقة دخول تابعة للعميل», «معرّف جهاز البصمة»). Read off the
    // SELECTED option, not the row: every option of the prototype's kind select is in the
    // DOM of every row, so "the words are in there somewhere" proves nothing.
    expect(identifierKindShown(badge), 'the client badge is not labelled as one').toMatch(
      /بطاقة دخول تابعة للعميل|كرت العميل|Badge/,
    )
    expect(
      identifierKindShown(identifierRow('12')),
      'the BioTime chain is not labelled as one',
    ).toMatch(/معرّف جهاز البصمة|ساعة البصمة|BioTime/)

    openTab('documents')
    await waitFor(() => expect(callsTo('GET', DOCUMENTS).length).toBeGreaterThan(0))

    const text = pageText()
    for (const token of [
      'biotime_id',
      'client_badge',
      'internal_reference',
      'statement_serial',
      'id_passport',
      'contract_scan',
      'pay_rate_kind',
      'hourly',
    ]) {
      expect(text, `«${token}» is being shown to the user instead of its Arabic label`).not.toContain(
        token,
      )
    }
  })
})

// ── the link into E-3 («إدارة العقود») ──────────────────────────────────────
//
// The user asked in the field for how to reach E-3 from E-2 and found nothing wired.
// This link is that fix: it reuses E-3's own route (`nav/screens.ts`) rather than
// building a second contracts UI, carries the open person forward as `?person=`, and
// is gated on E-3's own route permission (`identity.contract.read`) — narrower than
// what opens E-2 itself, so a session that can read the file may still lack it
// (`matrix.ts`: external_client_rep, employee_self_service).

describe('the link into E-3 («إدارة العقود»)', () => {
  it('a session holding identity.contract.read sees «إدارة العقود» and it opens E-3 for this man', async () => {
    serveAsHr()
    mount()
    await waitForPerson()

    await waitFor(() =>
      expect(
        callsTo('GET', ME).length,
        'E-2 never asked for GET /api/auth/me — the link cannot be reading a permission it never fetched',
      ).toBeGreaterThan(0),
    )

    const [link] = await waitFor(() => {
      const buttons = screen.queryAllByRole('button', { name: /إدارة العقود/ })
      if (buttons.length === 0) {
        throw new Error('a session holding identity.contract.read does not see «إدارة العقود»')
      }
      return buttons
    })

    fireEvent.click(link!)

    // Reuses E-3's own registered route and carries the CURRENT person forward — not a
    // new contracts screen, and not a link that drops the man the operator had open.
    await waitFor(() =>
      expect(location, 'the link did not open E-3').toContain(E3.path),
    )
    expect(location).toContain(`person=${ATWIL}`)
  })

  it('a session without identity.contract.read does not render «إدارة العقود», and still sees the file', async () => {
    serveAsHr()
    serve('GET', ME, { body: ME_EXTERNAL_CLIENT_REP })
    mount()
    await waitForPerson()

    await waitFor(() =>
      expect(callsTo('GET', ME).length, 'E-2 never asked for GET /api/auth/me').toBeGreaterThan(0),
    )
    await waitFor(() => contractRow('1.2500'))

    expect(
      screen.queryAllByRole('button', { name: /إدارة العقود/ }),
      'a session without identity.contract.read still sees «إدارة العقود» — a link that always 403s is not a link',
    ).toHaveLength(0)

    // The rest of the file, including the contracts list itself, stays unconditional.
    expect(contractRow('1.2500')).toBeTruthy()
  })
})

// ── a contract's tags, granted and ended from its own row (A-16's modal and hooks) ──

describe.each(['basic', 'documents'] as const)('tagging a contract from the file — %s tab', (tab) => {
  const TAG_HAZARD = '01TAG0000000000000000HZRD'
  const TAG_PERSON_ONLY = '01TAG0000000000000000PRSN'
  const MEMBERSHIP = '01TAGMEMBER00000000000001'
  const TAGS = /^\/api\/tags(\?|$)/
  const tagRow = (id: string, name_ar: string, applies_to: string[]) =>
    ({ id, name_ar, description: null, applies_to, created_at: '2026-05-01T06:00:00.000Z', retired_at: null })
  // Contract fixtures carry tag ids; the catalogue supplies their Arabic names.
  const catalogue = [
    tagRow(TAG_NIGHT, 'ليلي', ['contract']),
    tagRow(TAG_HAZARD, 'مناوبة خطرة', ['contract']),
    tagRow(TAG_PERSON_ONLY, 'دائم', ['person']),
  ]
  const ME_TAGGER = {
    ...ME_HR,
    permissions: [...ME_HR.permissions, 'tags.tag_membership.read', 'tags.tag_membership.create'],
  }

  function serveTagger() {
    serveAsHr()
    serve('GET', TAGS, { body: { rows: catalogue, total_row_count: catalogue.length, totals: {} } })
    serve('GET', ME, { body: ME_TAGGER })
  }

  it('grants a contract-level tag to that contract, with the reason, through POST /tags/{id}/members', async () => {
    serveTagger()
    serve('POST', new RegExp(`^/api/tags/${TAG_HAZARD}/members$`), {
      body: { id: MEMBERSHIP, tag_id: TAG_HAZARD, subject_kind: 'contract', subject_ref: CONTRACT_A, valid_from: todayIso(), valid_to: null },
    })
    mount()
    await waitForPerson()
    openTab(tab)
    const night = await waitFor(() => {
      const row = screen.getByText('ليلي').closest('tr')
      if (!row) throw new Error('the tagged contract row is missing')
      return row
    })
    fireEvent.click(await within(night).findByRole('button', { name: 'تاغ' }))

    const picker = await screen.findByLabelText('التاغ') as HTMLSelectElement
    const offered = await waitFor(() => {
      const names = Array.from(picker.options).map((option) => option.textContent?.trim())
      if (!names.includes('مناوبة خطرة')) throw new Error('the catalogue has not reached the picker')
      return names
    })
    expect(offered, 'a tag already on the contract is offered again').not.toContain('ليلي')
    expect(offered, 'a person-only tag is offered for a contract').not.toContain('دائم')

    fireEvent.change(picker, { target: { value: TAG_HAZARD } })
    const submit = screen.getByRole('button', { name: /حفظ العضوية/ }) as HTMLButtonElement
    expect(submit.disabled, 'saved without a reason (BR-16)').toBe(true)
    fireEvent.change(screen.getByLabelText(/السبب/), { target: { value: 'تكليف بموقع خطر' } })
    fireEvent.click(submit)

    const [post] = await waitFor(() => {
      const requests = callsTo('POST', /\/api\/tags\/[^/]+\/members$/)
      if (requests.length === 0) throw new Error('the membership was never sent')
      return requests
    })
    expect(post?.url).toContain(TAG_HAZARD)
    expect(JSON.parse(String(post?.init.body))).toEqual({
      subject_kind: 'contract', subject_ref: CONTRACT_A, valid_from: todayIso(), reason: 'تكليف بموقع خطر',
    })
  })

  it('ends a tag by closing THIS contract\'s membership today, never another subject\'s', async () => {
    serveTagger()
    serve('GET', new RegExp(`^/api/tags/${TAG_NIGHT}/members\\?`), {
      body: {
        rows: [{ id: MEMBERSHIP, tag_id: TAG_NIGHT, subject_kind: 'contract', subject_ref: CONTRACT_A, valid_from: '2026-05-01', valid_to: null }],
        total_row_count: 1, totals: {},
      },
    })
    serve('PATCH', new RegExp(`^/api/tags/${TAG_NIGHT}/members/${MEMBERSHIP}$`), {
      body: { id: MEMBERSHIP, tag_id: TAG_NIGHT, subject_kind: 'contract', subject_ref: CONTRACT_A, valid_from: '2026-05-01', valid_to: todayIso() },
    })
    mount()
    await waitForPerson()
    openTab(tab)
    const night = await waitFor(() => {
      const row = screen.getByText('ليلي').closest('tr')
      if (!row) throw new Error('the tagged contract row is missing')
      return row
    })
    fireEvent.click(await within(night).findByRole('button', { name: 'إنهاء التاغ ليلي' }))

    fireEvent.change(await screen.findByLabelText(/السبب/), { target: { value: 'انتهت المناوبة الليلية' } })
    const submit = screen.getByRole('button', { name: /حفظ العضوية/ }) as HTMLButtonElement
    await waitFor(() => expect(submit.disabled, 'the membership was never looked up').toBe(false))

    const [lookup] = callsTo('GET', new RegExp(`/api/tags/${TAG_NIGHT}/members\\?`))
    expect(lookup?.url, 'the lookup is not narrowed to this contract').toContain(`subject_ref=${CONTRACT_A}`)

    fireEvent.click(submit)
    const [patch] = await waitFor(() => {
      const requests = callsTo('PATCH', /\/api\/tags\/[^/]+\/members\/[^/]+$/)
      if (requests.length === 0) throw new Error('the membership was never closed')
      return requests
    })
    expect(JSON.parse(String(patch?.init.body))).toEqual({ valid_to: todayIso(), reason: 'انتهت المناوبة الليلية' })
    expect(callsTo('DELETE', /\/api\/tags\//), 'a membership is closed, never deleted (INV-10)').toHaveLength(0)
  })

  it('offers neither control to a reader without the membership grant', async () => {
    serveAsHr()
    serve('GET', TAGS, { body: { rows: catalogue, total_row_count: catalogue.length, totals: {} } })
    mount()
    await waitForPerson()
    openTab(tab)
    const night = await waitFor(() => {
      const row = screen.getByText('ليلي').closest('tr')
      if (!row) throw new Error('the tagged contract row is missing')
      return row
    })
    await waitFor(() => expect(within(night).getByText('ليلي')).toBeTruthy())
    expect(within(night).queryByRole('button', { name: 'تاغ' })).toBeNull()
    expect(within(night).queryByRole('button', { name: /إنهاء التاغ/ })).toBeNull()
  })
})


describe('employee-level tags in the documents tab', () => {
  const tagId = '01TAG0000000000000FIRSTAID'
  const member = { id: '01MEMBERPERSON00000000001', tag_id: tagId, subject_kind: 'person', subject_ref: ATWIL, valid_from: '2026-01-01', valid_to: null }
  const membersPath = new RegExp(`^/api/tags/${tagId}/members\\?`)
  function setup(permissions = ['tags.tag_membership.read', 'tags.tag_membership.create']) {
    serveAsHr()
    serve('GET', ME, { body: { ...ME_HR, permissions: [...ME_HR.permissions, ...permissions] } })
    serve('GET', /^\/api\/tags(\?|$)/, { body: { rows: [
      { id: tagId, name_ar: 'مدرب إسعافات أولية', applies_to: ['person'], retired_at: null },
      { id: 'contract-only', name_ar: 'للعقود فقط', applies_to: ['contract'], retired_at: null },
      { id: 'retired', name_ar: 'تاغ مؤرشف', applies_to: ['person'], retired_at: '2026-01-01' },
    ], total_row_count: 3, totals: {} } })
    serve('GET', /^\/api\/tags\/retired\/members\?/, { body: { rows: [], total_row_count: 0, totals: {} } })
    serve('GET', membersPath, { body: { rows: [], total_row_count: 0, totals: {} } })
  }

  it('assigns to the person without contracts and refreshes the displayed memberships', async () => {
    setup()
    serve('GET', CONTRACTS, { body: { rows: [], total_row_count: 0, totals: {} } })
    serve('POST', new RegExp(`^/api/tags/${tagId}/members$`), () => {
      serve('GET', membersPath, { body: { rows: [member], total_row_count: 1, totals: {} } })
      return { body: member }
    })
    mount()
    await waitForPerson()
    openTab('documents')
    const add = await screen.findByRole('button', { name: 'إضافة تاغ للموظف' })
    await waitFor(() => expect((add as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(add)
    const picker = screen.getByLabelText('تاغ الموظف')
    expect(within(picker).queryByText('للعقود فقط')).toBeNull()
    expect(within(picker).queryByText('تاغ مؤرشف')).toBeNull()
    fireEvent.change(picker, { target: { value: tagId } })
    const save = screen.getByRole('button', { name: 'حفظ العضوية' })
    expect((save as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('السبب'), { target: { value: 'أكمل التدريب' } })
    fireEvent.click(save)
    await screen.findByRole('button', { name: 'إنهاء تاغ الموظف' })
    expect(JSON.parse(String(callsTo('POST', /\/tags\/[^/]+\/members$/)[0]?.init.body))).toEqual({
      subject_kind: 'person', subject_ref: ATWIL, valid_from: todayIso(), reason: 'أكمل التدريب',
    })
    expect(screen.getByText('مدرب إسعافات أولية')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'إضافة تاغ للموظف' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('ends only the employee membership and refreshes the list', async () => {
    setup()
    serve('GET', membersPath, { body: { rows: [member, { ...member, id: 'contract-member', subject_kind: 'contract' }], total_row_count: 2, totals: {} } })
    serve('PATCH', new RegExp(`^/api/tags/${tagId}/members/${member.id}$`), () => {
      serve('GET', membersPath, { body: { rows: [], total_row_count: 0, totals: {} } })
      return { body: { ...member, valid_to: todayIso() } }
    })
    mount()
    await waitForPerson()
    openTab('documents')
    const end = await screen.findByRole('button', { name: 'إنهاء تاغ الموظف' })
    fireEvent.click(end)
    fireEvent.change(screen.getByLabelText('السبب'), { target: { value: 'انتهت صلاحية التدريب' } })
    fireEvent.click(screen.getByRole('button', { name: 'حفظ العضوية' }))
    await screen.findByText('لا توجد تاغات سارية لهذا الموظف.')
    expect(callsTo('GET', membersPath)[0]?.url).toContain(`subject_ref=${ATWIL}`)
    expect(JSON.parse(String(callsTo('PATCH', /\/tags\//)[0]?.init.body))).toEqual({ valid_to: todayIso(), reason: 'انتهت صلاحية التدريب' })
  })

  it('shows memberships without write controls to a reader', async () => {
    setup(['tags.tag_membership.read'])
    serve('GET', membersPath, { body: { rows: [member], total_row_count: 1, totals: {} } })
    mount()
    await waitForPerson()
    openTab('documents')
    await screen.findByText('مدرب إسعافات أولية')
    expect(screen.queryByRole('button', { name: 'إضافة تاغ للموظف' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'إنهاء تاغ الموظف' })).toBeNull()
  })

  it('does not request memberships without read permission', async () => {
    setup([])
    mount()
    await waitForPerson()
    openTab('documents')
    await screen.findByText('لا تملك صلاحية عرض إسنادات التاغات.')
    expect(callsTo('GET', membersPath)).toHaveLength(0)
  })

  it('reports a failed membership read instead of claiming there are no tags', async () => {
    setup()
    serve('GET', membersPath, { status: 403, body: PERMISSION_DENIED })
    mount()
    await waitForPerson()
    openTab('documents')
    await screen.findByText('تعذّر تحميل تاغات الموظف')
    expect(screen.queryByText('لا توجد تاغات سارية لهذا الموظف.')).toBeNull()
    expect((screen.getByRole('button', { name: 'إضافة تاغ للموظف' }) as HTMLButtonElement).disabled).toBe(true)
  })
})

// ── PD-673 R9 / study §12.0b: the exempt flag's precondition and its refusal ────
//
// OD-6 made «fingerprint-exempt» a statement about PAY, not about punch hardware: it is
// one dated, per-contract predicate (flag AND `pay_rate_kind = 'monthly'` AND a
// `fixed_salary_no_premiums` policy resolved on the date). E-2 sets the flag, so it is
// where an operator meets the first clause, and the two things below are what the screen
// owes them: the precondition stated where the box is, and a refusal that says what to do
// next rather than only what went wrong.
describe('E-2 «معفى من البصمة» — the flag needs a monthly fixed pay (PD-673 R9)', () => {
  /**
   * The 422 exactly as `FingerprintExemptRequiresFixedPay` builds it
   * (`packages/contracts/src/errors.ts`): one code, one Arabic sentence, and
   * `details.contracts[]` naming the offending contracts by pay-rate kind.
   */
  const EXEMPT_REFUSAL = {
    code: 'FingerprintExemptRequiresFixedPay',
    message_ar: 'الإعفاء من البصمة يتطلب أجرًا شهريًا ثابتًا',
    message_en: 'E-2: «fingerprint-exempt» is fixed monthly pay only (PD-673 R9).',
    details: {
      field: 'fingerprint_exempt',
      refusal: 'E-2',
      person_id: ATWIL,
      contracts: [{ employment_contract_id: '01CONTRACT00000000000DAILY', pay_rate_kind: 'daily', relation: 'live' }],
    },
    trace_id: '01TRACE00000000000000E041',
  }

  function setupExempt(personOverrides: Partial<PersonRow> = {}, contractOverrides: Partial<EmploymentContractRow> = {}) {
    serveAsHr()
    serve('GET', PERSON, { body: { ...atwilForHr, fingerprint_exempt: false, ...personOverrides } })
    serve('GET', CONTRACTS, {
      body: listOf([contractOf({ id: '01CONTRACT00000000000DAILY', pay_rate_kind: 'daily', ...contractOverrides })]),
    })
    mount()
    return waitForPerson()
  }

  it('states the monthly fixed-pay precondition beside the flag that sets it', async () => {
    await setupExempt()
    openTab('compliance')
    // RED PROOF: the requirement paragraph is `TESTIDS.e2.exemptRequirement`
    // (`app/src/pages/employee/E02EmployeeFile.tsx`). Revert that `<p>` and this fails
    // with «Unable to find an element by: [data-testid="e2-exempt-requirement"]».
    const requirement = await screen.findByTestId('e2-exempt-requirement')
    expect(requirement.textContent ?? '').toContain('بأجر شهري ثابت')
  })

  it('warns BEFORE the save when the person holds a non-monthly contract', async () => {
    await setupExempt()
    openTab('compliance')
    fireEvent.click(await screen.findByTestId('e2-fingerprint-exempt'))

    // The warning names the contract's pay-rate LABEL, never an id: the operator's
    // decision is about a rate, and a ULID on screen tells them nothing.
    // RED PROOF: `nonMonthlyContracts` is the useMemo filtering `contractRows` by
    // `pay_rate_kind !== 'monthly'`; drop the `Callout` and this fails on the missing
    // `e2-exempt-warning` testid.
    const warning = await screen.findByTestId('e2-exempt-warning')
    expect(warning.textContent ?? '').toContain('أجر')
    // The two-step remedy, because the contract write cannot clear the flag in one request.
    expect(warning.textContent ?? '').toContain('صفحة عقوده')
  })

  it('does not warn while the flag is still off', async () => {
    await setupExempt()
    openTab('compliance')
    await screen.findByTestId('e2-fingerprint-exempt')
    expect(screen.queryByTestId('e2-exempt-warning')).toBeNull()
  })

  it('shows the refusal in Arabic by error code, with the two-step remedy', async () => {
    await setupExempt()
    serve('PUT', PERSON, { status: 422, body: EXEMPT_REFUSAL })
    openTab('compliance')
    fireEvent.click(await screen.findByTestId('e2-fingerprint-exempt'))
    // `fingerprint_exempt` is a REASONED_PERSON_FIELD (`REASONED_PERSON_FIELDS`), so the
    // form demands a change reason before it will send anything — with it left blank the
    // save is refused client-side and the server is never asked, which would make this
    // test pass for the wrong reason if the 422 envelope were ignored.
    fireEvent.change(await screen.findByTestId('e2-change-reason'), { target: { value: 'اعتماد الموظف ضمن فئة الإعفاء' } })
    save()

    // RED PROOF: the callout renders `exemptRefusalAr(updatePerson.error)` (E-2
    // save-refusal callout). Revert it to plain `messageOf` and this still finds the
    // sentence but NOT the second half — the remedy — and fails on the «امسح علامة» text.
    const callout = await screen.findByTestId('e2-error')
    const text = callout.textContent ?? ''
    expect(text).toContain('الإعفاء من البصمة يتطلب أجرًا شهريًا ثابتًا')
    // The two-step path, in plain Arabic, with no internal reference beside it.
    expect(text).toContain('امسح علامة')
    // No English half of the envelope leaks into a rendered refusal.
    expect(text).not.toContain('fingerprint-exempt')
    expect(text).not.toContain('PD-673')
  })
})
