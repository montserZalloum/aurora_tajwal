import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import E07FieldOnboarding from '../../src/pages/employee/E07FieldOnboarding'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'
import { createOnboardingSchema } from '@tajwal/contracts'

/**
 * E-7 «التسجيل الميداني» against the real API (spec §5, `FR-EMP-8`).
 *
 * Automates gate.md §3 check 7 in full — *"E-7 on a tablet width: photograph (upload)
 * an id, OCR suggestions fill the fields, submit; as HR approve it → the person gets a
 * job number and can receive a contract"* — plus the three rules that check hides:
 * `INV-8` (a machine may present evidence and may not reach a verdict), PD-44 (a
 * sensitive refusal needs a reason), and DS-54 (this is a tablet in the sun, not a
 * desktop form shrunk). What is left for a human at the gate is confirming it against a
 * running server, not discovering whether it works.
 *
 * The screen is approved UI (PD-6): it is wired in place, never rewritten. Today it
 * reads the module-level `DOC_TILES`, `OCR_FIELDS`, `OCR_DEFAULTS`, `APPROVERS`,
 * `PROVISIONAL_NO` and `SUBMITTED_AT_LABEL` constants in `E07FieldOnboarding.tsx`, and
 * its four steps are `useState` with no network underneath them at all — so every
 * assertion below fails. That is the point.
 *
 * Written red for P1-T18's test half; made green by P1-T18 (`app/src/api/onboarding.ts`
 * + `E07FieldOnboarding.tsx`).
 *
 * Three deliberate choices worth stating once:
 *
 *   `fetch` is stubbed with `vi.stubGlobal`, not msw. tasks.md suggests msw; msw is not
 *   installed and `app/test/api-client.spec.ts`, `auth-boundary.spec.tsx` and the five
 *   p0 page specs already share a working fetch-stub pattern. One convention beats two.
 *   The harness below is `a09.spec.tsx`'s, unchanged where it did not need changing.
 *
 *   Every mocked payload is the shape the server really sends, copied from the landed
 *   code rather than invented: `OnboardingDraft` and `OcrSuggestions` from
 *   `packages/contracts/src/onboarding.ts` (snake_case, straight off the Zod schema),
 *   `PersonDocument` from the same file, and `OnboardingApproval` from
 *   `api/src/kernel/identity/onboarding/index.ts` — which is a plain service type and
 *   therefore **camelCase**, `{draft, personId, masterJobNumber}`, while everything
 *   around it is snake_case. That mixture is in the landed code, not a slip here, and a
 *   client that guesses `master_job_number` renders an empty job number for a man who
 *   has one.
 *
 *   The OCR reading below is NOT the stub's own reading. `onboarding.ocr.ts` deliberately
 *   returns the prototype's four values («خالد سعيد الطراونة», `9911234567`, …) so the
 *   wired screen shows what the demo showed — which means asserting on them would pass
 *   just as well against the module-level `OCR_DEFAULTS` this task exists to delete. A
 *   different man is read off the id here for exactly that reason.
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const E7 = screenDef('E-7')

// ── the fixture: one man being registered on a tablet at الشيدية ─────────────
//
// spec §2.4 walks the flow the screen walks: create `onboarding_draft` +
// `person(status = draft)` → upload documents → `OcrAssist.suggest(document)` → the
// engineer edits → submit → HR approves or rejects with a reason.

const DRAFT = '01ONBOARDINGDRAFT00000001'
const PERSON = '01PERSONDRAFT00000000001'
const DOC_ID_CARD = '01DOCUMENT000000IDPASS01'
const DOC_PHOTO = '01DOCUMENT00000000PHOTO1'
const ENGINEER = '01USER000000000ENGINEER1'
const HR = '01USER00000000000000HR01'

/**
 * What `approve()` mints. `nextMasterJobNumber` is
 * `(COALESCE(MAX(master_job_number::bigint), 89999) + 1)::text` — a bare numeric string,
 * which is why it has to render through `<Code>`/`.num` and not as Arabic body text
 * (DS-11 / DS-51).
 */
const MASTER_JOB_NUMBER = '90013'

/**
 * The engineer types what he HEARS, before any photograph exists, because
 * `createOnboardingSchema` will not create a draft without `site_id`, `name_ar` and
 * `hire_date` — and it will not, for case A10's reason: the Tadamon sheets kept hire
 * dates inside the name string and nobody could compute end of service. So step 1 asks
 * for the three fields the row cannot exist without, and the OCR corrects the spelling
 * afterwards through `PUT /onboarding/{id}` — which is precisely what `update()` is for
 * («the engineer's corrections after OCR — a subset, not a replacement»).
 *
 * The typed name and the read name differ on purpose. That gap is the case-A6 gap in
 * miniature: a name is a spelling, never a key, and the only thing that makes these one
 * man is that they are one row.
 */
const NAME_AS_HEARD = 'محمود الشوبكي'
const NAME_ON_THE_ID = 'محمود عوض الشوبكي'
const HIRE_DATE = '2026-09-03'
const SITE_HOME = 'CEM'
const SITE_CHOSEN = 'JPMC'

type OnboardingStatus = 'in_progress' | 'submitted' | 'approved' | 'rejected'

/** `OcrSuggestion` — `packages/contracts/src/onboarding.ts`. */
type ApiOcrSuggestion = {
  field: 'name_ar' | 'national_id' | 'birth_date' | 'nationality'
  value: string
  /** Whole percent, 0–100. A suggestion is never a verdict, whatever the number says. */
  confidence: number
  /**
   * Never true from a provider. `accepted` is what the ENGINEER sets by confirming; the
   * stub hard-codes `false` and nothing in phase 1 ever writes `true` — the confirmation
   * travels as a corrected value on `PUT /onboarding/{id}`, with a human behind it.
   */
  accepted: boolean
}

/** `OcrSuggestions` — the `ocr_suggestions` jsonb, and `POST /ocr`'s whole response. */
type ApiOcrSuggestions = {
  document_id: string
  provider: string
  fields: ApiOcrSuggestion[]
}

/** An `onboarding_draft` row exactly as `mapOnboardingDraft` sends it. */
type ApiOnboardingDraft = {
  id: string
  person_id: string
  /** The queue's own label snapshot (`onboardingDraftSchema`); absent on the capture row. */
  person_name_ar?: string | null
  site_id: string
  submitted_by: string
  submitted_at: string | null
  status: OnboardingStatus
  reviewed_by: string | null
  reviewed_at: string | null
  rejection_reason: string | null
  ocr_suggestions: ApiOcrSuggestions | null
}

/**
 * Note what is NOT on this row: no name, no national id, no birth date, no phone. Those
 * columns live on the `person` the draft created, and `GET /onboarding/{id}` does not
 * project them. The temporary file the engineer is looking at is therefore HIS OWN form
 * state plus the two ids the server minted — a screen that renders `draft.name_ar` shows
 * a blank card.
 */
const draftInProgress: ApiOnboardingDraft = {
  id: DRAFT,
  person_id: PERSON,
  site_id: SITE_HOME,
  submitted_by: ENGINEER,
  submitted_at: null,
  status: 'in_progress',
  reviewed_by: null,
  reviewed_at: null,
  rejection_reason: null,
  ocr_suggestions: null,
}

/** Midday UTC so the rendered `dd/MM/yyyy` is the same date in every runner's timezone. */
const SUBMITTED_AT = '2026-09-03T12:04:00.000Z'

const draftSubmitted: ApiOnboardingDraft = {
  ...draftInProgress,
  status: 'submitted',
  submitted_at: SUBMITTED_AT,
}

/**
 * The row HR's queue lists: the draft plus the `person_name_ar` snapshot the server
 * projects for the review queue (`onboardingDraftSchema`). The capture flow never
 * needed that label, which is why it is an override here and not on `draftSubmitted`.
 */
const SUBMITTED_ROW: ApiOnboardingDraft = { ...draftSubmitted, person_name_ar: NAME_ON_THE_ID }

/**
 * `GET /api/auth/me` — the two sessions this screen distinguishes (`matrix.ts`).
 *
 * The ENGINEER holds `create`/`submit`/`read`: no `approve`, so E-7 opens on the
 * capture flow and the queue is never asked for. HR holds `create`/`submit`/`read` plus
 * `approve`/`reject`: E-7 opens on the pending-approval card, which is what a reviewer
 * needs first.
 */
const ME_ENGINEER = {
  user: { id: ENGINEER, login: 'field@tajwal.jo', display_name: 'مهندس ميداني' },
  realm: 'staff' as const,
  roles: ['site_engineer'],
  permissions: ['identity.onboarding.create', 'identity.onboarding.submit', 'identity.onboarding.read'],
  scopes: [],
  field_visibility: {},
}

const ME_HR = {
  user: { id: HR, login: 'hr@tajwal.jo', display_name: 'موارد بشرية' },
  realm: 'staff' as const,
  roles: ['hr_officer'],
  permissions: ['identity.onboarding.read', 'identity.onboarding.approve', 'identity.onboarding.reject', 'identity.onboarding.create', 'identity.onboarding.submit'],
  scopes: [],
  field_visibility: {},
}

const REJECTION_REASON = 'صورة الهوية غير واضحة — أعد التقاط الوجه الأمامي'

const draftRejected: ApiOnboardingDraft = {
  ...draftSubmitted,
  status: 'rejected',
  reviewed_by: HR,
  reviewed_at: '2026-09-03T13:10:00.000Z',
  rejection_reason: REJECTION_REASON,
}

/**
 * `POST /onboarding/{id}/ocr` — the four fields `OCR_SUGGESTION_FIELDS` allows, and
 * nothing else. The prototype shows seven («رقم الوثيقة», «تاريخ انتهاء الوثيقة»,
 * «المهنة المقترحة»); three of them are readings no provider in this phase produces, and
 * a suggested PROFESSION is a verdict wearing a suggestion's clothes.
 */
const OCR_FROM_THE_ID_CARD: ApiOcrSuggestions = {
  document_id: DOC_ID_CARD,
  provider: 'stub',
  fields: [
    { field: 'name_ar', value: NAME_ON_THE_ID, confidence: 96, accepted: false },
    { field: 'national_id', value: '9861027744', confidence: 94, accepted: false },
    { field: 'birth_date', value: '1986-11-02', confidence: 88, accepted: false },
    { field: 'nationality', value: 'مصري', confidence: 98, accepted: false },
  ],
}

/** The same photograph, read badly: one field the engineer has to look at himself. */
const OCR_WITH_A_WEAK_READING: ApiOcrSuggestions = {
  ...OCR_FROM_THE_ID_CARD,
  fields: [
    { field: 'name_ar', value: NAME_ON_THE_ID, confidence: 96, accepted: false },
    { field: 'national_id', value: '9861O27744', confidence: 41, accepted: false },
    { field: 'birth_date', value: '1986-11-02', confidence: 88, accepted: false },
    { field: 'nationality', value: 'مصري', confidence: 98, accepted: false },
  ],
}

/** What the engineer's own eyes make of the weak reading: an O that is a zero. */
const CORRECTED_NATIONAL_ID = '9861027744'

/** `PersonDocument` — the row `writePersonDocument` inserts, bytes on the volume. */
function documentOfKind(kind: string) {
  return {
    id: kind === 'photo' ? DOC_PHOTO : DOC_ID_CARD,
    person_id: PERSON,
    kind,
    // The ObjectStore key. The bytes live on a volume the database disk never sees (PD-2).
    object_key: `person-documents/${kind}/01OBJECT0000000000000001`,
    content_type: 'image/jpeg',
    uploaded_by: ENGINEER,
    uploaded_at: '2026-09-03T11:58:00.000Z',
    verified_by: null,
    verified_at: null,
    ocr_fields: null,
    expires_on: null,
    archived_at: null,
  }
}

/**
 * `OnboardingApproval` — camelCase, because it is a service type and not a Zod schema.
 * `masterJobNumber` is assigned here, never reused, never edited (spec §2.2); the person
 * moves to `probation` in the same transaction, which is what makes him somebody the
 * 0106 trigger will let hold a contract.
 */
const APPROVAL = {
  draft: {
    ...draftSubmitted,
    status: 'approved' as const,
    reviewed_by: HR,
    reviewed_at: '2026-09-03T13:22:00.000Z',
  },
  personId: PERSON,
  masterJobNumber: MASTER_JOB_NUMBER,
}

/** `assertUploadable`'s refusal, envelope and Arabic verbatim (`document.service.ts`). */
const DOCUMENT_NOT_ACCEPTED = {
  code: 'ValidationFailed',
  message_ar: 'الوثيقة غير مقبولة',
  message_en: 'a document is an image or a PDF; this one is application/zip',
  details: {
    fields: [
      {
        path: 'file',
        code: 'unsupported_type',
        message_ar: 'يُقبل من الوثائق الصور وملفات PDF فقط',
        message_en: 'a document is an image or a PDF; this one is application/zip',
      },
    ],
  },
  trace_id: '01TRACE00000000000000E071',
}

/** `requireReason`'s refusal (PD-44, `onboarding.errors.ts`), envelope verbatim. */
const REASON_REQUIRED = {
  code: 'ReasonRequired',
  message_ar: 'السبب مطلوب لهذا الإجراء: reject onboarding draft',
  message_en: 'reject onboarding draft requires a reason of at least 3 characters',
  details: { draft_id: DRAFT, action: 'reject onboarding draft' },
  trace_id: '01TRACE00000000000000E072',
}

/** `onboarding.service.ts`: a `?draft=` link to a draft that has since been removed. 404. */
const DRAFT_NOT_FOUND = {
  code: 'NotFound',
  message_ar: 'المسودة غير موجودة',
  message_en: `onboarding draft ${DRAFT} was not found`,
  details: { draft_id: DRAFT },
  trace_id: '01TRACE00000000000000E074',
}

/** `createOnboardingSchema` refusing a hire date that is not `yyyy-MM-dd` (case A10). */
const HIRE_DATE_REQUIRED = {
  code: 'ValidationFailed',
  message_ar: 'تاريخ المباشرة مطلوب بصيغة سنة-شهر-يوم',
  message_en: 'hire_date: a date as yyyy-MM-dd',
  details: { fields: [{ path: 'hire_date', code: 'invalid_string' }] },
  trace_id: '01TRACE00000000000000E073',
}

/** The list envelope every list endpoint returns (CONVENTIONS §4, `ListResponse`). */
const listOf = <T,>(rows: T[]) => ({ rows, total_row_count: rows.length, totals: {} })

/**
 * Courtesy routes, and not E-7's own endpoints. The site select is the one assignment
 * `createOnboardingSchema` carries, so it has to come from `GET /api/sites` once the
 * screen stops importing `SITES` from `src/data` (CONVENTIONS §6) — but the site,
 * department and title lists belong to P1-T12's brief, not to this one. They are answered
 * here so that a screen which asks for them fails this file on an onboarding assertion
 * rather than on a 501 nobody meant to write, and a screen which does not ask for them
 * fails nothing here at all. Rows are `SiteRow` / `DepartmentRow` (`contracts/src/org.ts`).
 */
const SITE_ROWS = [
  {
    id: SITE_HOME,
    legal_entity_id: 'TAJWAL',
    client_id: 'CL-01',
    code: SITE_HOME,
    name_ar: 'سمنترا',
    name_en: 'Cementra',
    geo_label: 'الرشادية — الطفيلة',
    geo_lat: null,
    geo_lng: null,
    timezone: 'Asia/Amman',
    profile_id: null,
    tone: 'blue',
    archived_at: null,
    created_by: 'seed',
    created_at: '2026-01-01T00:00:00.000Z',
  },
  {
    id: SITE_CHOSEN,
    legal_entity_id: 'TAJWAL',
    client_id: 'CL-02',
    code: SITE_CHOSEN,
    name_ar: 'الفوسفات — الشيدية',
    name_en: 'JPMC Shadeeh',
    geo_label: 'الشيدية — معان',
    geo_lat: null,
    geo_lng: null,
    timezone: 'Asia/Amman',
    profile_id: null,
    tone: 'emerald',
    archived_at: null,
    created_by: 'seed',
    created_at: '2026-01-01T00:00:00.000Z',
  },
]

const DEPARTMENT_ROWS = [
  {
    id: '01DEPARTMENT00000000001',
    legal_entity_id: 'TAJWAL',
    site_id: SITE_CHOSEN,
    code: 'MAINT-C',
    name_ar: 'الصيانة المركزية',
    name_en: null,
    opened_on: '2026-01-01',
    closed_on: null,
    outside_base_contract: false,
    price_list_override_id: null,
    cost_centre: null,
    headcount: 41,
    created_by: 'seed',
    created_at: '2026-01-01T00:00:00.000Z',
  },
]

// ── the fetch stub (the a09.spec.tsx harness) ───────────────────────────────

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
  lastLocation = ''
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
      // (`app/test/api-client.spec.ts`).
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
          message_en: `e07.spec.tsx has no route for ${method} ${url}`,
        }),
        { status: 501, headers: { 'content-type': 'application/json' } },
      ),
    )
  })
  vi.stubGlobal('fetch', fetchMock)
  setOnline(true)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  // The own accessor `setOnline` defined is removed so the next file gets jsdom's own
  // `Navigator.prototype.onLine` back.
  delete (window.navigator as unknown as { onLine?: boolean }).onLine
})

/** The happy path end to end: one draft, two photographs, one reading, one approval. */
function serveTheWholeFlow() {
  // The engineer's own session: no `identity.onboarding.approve`, so the capture flow
  // opens (and stays open after a submission) rather than HR's queue.
  serve('GET', /^\/api\/auth\/me$/, { body: ME_ENGINEER })
  serve('GET', /^\/api\/onboarding\/candidates\?/, { body: listOf([]) })
  serve('POST', /^\/api\/onboarding$/, { body: draftInProgress })
  serve('GET', new RegExp(`^/api/onboarding/${DRAFT}$`), { body: draftInProgress })
  serve('POST', new RegExp(`^/api/onboarding/${DRAFT}/documents$`), (_match, init) => ({
    body: documentOfKind(uploadedKind(init)),
  }))
  serve('POST', new RegExp(`^/api/onboarding/${DRAFT}/ocr$`), { body: OCR_FROM_THE_ID_CARD })
  serve('PUT', new RegExp(`^/api/onboarding/${DRAFT}$`), (_match, init) => ({
    body: { ...draftInProgress, site_id: String(jsonBody(init)['site_id'] ?? SITE_HOME) },
  }))
  serve('POST', new RegExp(`^/api/onboarding/${DRAFT}/submit$`), { body: draftSubmitted })
  serve('POST', new RegExp(`^/api/onboarding/${DRAFT}/approve$`), { body: APPROVAL })
  serve('POST', new RegExp(`^/api/onboarding/${DRAFT}/reject$`), { body: draftRejected })

  serve('GET', /^\/api\/sites(\?|$)/, { body: listOf(SITE_ROWS) })
  serve('GET', /^\/api\/sites\/[^/]+\/departments/, { body: listOf(DEPARTMENT_ROWS) })
  serve('GET', /^\/api\/job-titles(\?|$)/, { body: listOf([]) })
  serve('GET', /^\/api\/lookups\/nationalities(\?|$)/, { body: listOf([]) })
}

function mount() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[E7.path]}>
        <E07FieldOnboarding screen={E7} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

/**
 * The URL, observed from inside the router. The deep link's whole point is that
 * `?draft=` survives a refresh, so the cases that click a queue row or submit a
 * draft have to read the location the app actually navigated to — not just a fetch
 * that happened to fire.
 */
let lastLocation = ''

function LocationProbe() {
  const location = useLocation()
  lastLocation = `${location.pathname}${location.search}`
  return null
}

/** Mount E-7 at an arbitrary entry (the deep-link cases), with the URL observable. */
function mountAt(initial: string) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[initial]}>
        <LocationProbe />
        <E07FieldOnboarding screen={E7} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

/**
 * Let the page stop moving before asserting that NOTHING was sent — `waitFor` on an
 * empty request log resolves on its first poll, before a mutation it was meant to
 * catch has run (`a02.spec.tsx`'s own note). Used by the permission case.
 */
async function settle() {
  for (let i = 0; i < 3; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
  }
}

/**
 * The routes the review view needs: a session, the draft row, its documents and the
 * site catalogue. Later `serve` registrations win, so a case can override any half.
 */
function serveReview({
  me = ME_HR,
  draft = SUBMITTED_ROW,
  documents = [documentOfKind('id_passport'), documentOfKind('photo')],
}: {
  me?: typeof ME_HR | typeof ME_ENGINEER
  draft?: ApiOnboardingDraft
  documents?: ReturnType<typeof documentOfKind>[]
} = {}) {
  serve('GET', /^\/api\/auth\/me$/, { body: me })
  serve('GET', new RegExp(`^/api/onboarding/${DRAFT}$`), { body: draft })
  serve('GET', new RegExp(`^/api/persons/${PERSON}/documents`), { body: listOf(documents) })
  serve('GET', /^\/api\/sites(\?|$)/, { body: listOf(SITE_ROWS) })
}

// ── reading the page ────────────────────────────────────────────────────────

/**
 * The smallest ancestor of a label that also contains `selector`.
 *
 * `Field` renders `<label>` and its control as siblings with no `htmlFor` (it is a
 * primitive this task may not edit), so `getByLabelText` finds nothing on this page and
 * every control has to be reached from the text beside it. Walking up from the label
 * rather than down from a container is what makes these helpers survive whatever markup
 * the wiring lane chooses — a `<label>` wrapping a hidden input, a tile with a ref, a
 * `Field` with a `Select`.
 */
function ownerOf(label: RegExp, selector: string): HTMLElement | null {
  for (const found of screen.queryAllByText(label)) {
    let node: HTMLElement | null = found
    while (node) {
      if (node.querySelector(selector)) return node
      node = node.parentElement
    }
  }
  return null
}

function controlFor(label: RegExp, selector: string): HTMLElement | null {
  return (ownerOf(label, selector)?.querySelector(selector) as HTMLElement | null) ?? null
}

function setValue(element: HTMLElement | null, value: string) {
  if (element) fireEvent.change(element, { target: { value } })
}

/**
 * The camera behind a capture tile. On a tablet «التقاط» is `<input type="file"
 * accept="image/*" capture>` and nothing else — there is no other way for a browser to
 * reach the back camera — so a tile with no file input cannot photograph anything, and
 * this throws saying exactly that rather than failing four assertions later.
 */
function cameraFor(tile: RegExp): HTMLInputElement {
  const input = controlFor(tile, 'input[type="file"]')
  if (!input) {
    throw new Error(
      `the ${tile.source} tile has no <input type="file"> — E-7 cannot photograph an id ` +
        '(gate.md §3.7 begins "photograph (upload) an id"), so nothing can reach ' +
        'POST /api/onboarding/{id}/documents',
    )
  }
  return input as HTMLInputElement
}

/** ~3 MB is a tablet photograph; three bytes is enough to prove which part went where. */
function photograph(name = 'id-front.jpg', type = 'image/jpeg') {
  return new File([new Uint8Array([0xff, 0xd8, 0xff])], name, { type })
}

function capture(tile: RegExp, file = photograph()) {
  fireEvent.change(cameraFor(tile), { target: { files: [file] } })
}

/**
 * Whatever step 1 offers to bring the draft into existence: a photograph if there is a
 * camera, otherwise the step's own primary action. Used by the cases that are about what
 * reaches `POST /api/onboarding` rather than about the gesture that started it, so their
 * failure is the missing request and not the missing input.
 */
function beginRegistration() {
  const camera = controlFor(/الهوية/, 'input[type="file"]')
  if (camera) fireEvent.change(camera, { target: { files: [photograph()] } })
  else fireEvent.click(primaryAction())
}

function button(name: RegExp, why: string): HTMLButtonElement {
  const [found] = screen.queryAllByRole('button', { name })
  if (!found) throw new Error(why)
  return found as HTMLButtonElement
}

/** The step's single primary action (DS-54: one per view). */
function primaryAction(): HTMLButtonElement {
  return button(
    /^(التالي|متابعة|إرسال للاعتماد|إرسال)/,
    'the step offers no primary action — DS-54 asks for exactly one per view',
  )
}

function next() {
  fireEvent.click(primaryAction())
}

function headerOf(init: RequestInit, name: string): string | undefined {
  return new Headers(init.headers as HeadersInit | undefined).get(name) ?? undefined
}

function callsTo(method: string, pattern: RegExp) {
  return calls.filter((call) => call.method === method && pattern.test(call.url))
}

function jsonBody(init: RequestInit): Record<string, unknown> {
  if (typeof init.body !== 'string') return {}
  try {
    return JSON.parse(init.body) as Record<string, unknown>
  } catch {
    return {}
  }
}

function formBody(init: RequestInit): FormData | null {
  return init.body instanceof FormData ? init.body : null
}

/** Which tile a multipart upload came from, so the stub can answer with its document. */
function uploadedKind(init: RequestInit): string {
  const kind = formBody(init)?.get('kind')
  return typeof kind === 'string' && kind ? kind : 'id_passport'
}

/** The page's text with runs of whitespace collapsed, for the phrase assertions. */
function pageText(): string {
  return (document.body.textContent ?? '').replace(/\s+/g, ' ')
}

function setOnline(value: boolean) {
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => value })
  window.dispatchEvent(new Event(value ? 'online' : 'offline'))
}

// ── walking the four steps ──────────────────────────────────────────────────

/**
 * Fill the three fields `createOnboardingSchema` will not create a row without. Written
 * best-effort — a missing field is not reported here but by the assertions on what the
 * create request actually carried, which is where the reader can see what was wrong.
 */
async function fillWhatCreateNeeds() {
  setValue(controlFor(/الاسم/, 'input'), NAME_AS_HEARD)
  setValue(controlFor(/تاريخ (المباشرة|التعيين)|المباشرة/, 'input'), HIRE_DATE)
  // The options come from `GET /api/sites`; a `change` fired before they exist leaves the
  // select at «— اختر —» and `site_id` goes out as '' — which the page now refuses locally.
  await waitFor(() =>
    expect(
      controlFor(/الموقع/, 'select')?.querySelector(`option[value="${SITE_CHOSEN}"]`),
      'the site options never arrived from GET /api/sites',
    ).not.toBeNull(),
  )
  setValue(controlFor(/الموقع/, 'select'), SITE_CHOSEN)
}

/**
 * Photograph the two required documents, one after the other.
 *
 * The wait between them is deliberate and is itself part of the specification: a tile
 * turns green when the SERVER has the photograph, not when a file was chosen, or an
 * engineer walks off a site believing an unsent picture was sent.
 */
async function captureBothDocuments() {
  capture(/الهوية/)
  await waitFor(() =>
    expect(
      callsTo('POST', /\/documents$/).length,
      'choosing a photograph for the id tile sent nothing — the tile is still local state',
    ).toBeGreaterThan(0),
  )
  capture(/صورة شخصية/, photograph('face.jpg'))
  await waitFor(() =>
    expect(
      callsTo('POST', /\/documents$/).length,
      'the second photograph never reached POST /api/onboarding/{id}/documents',
    ).toBeGreaterThan(1),
  )
}

/** Step 1 complete: the draft exists on the server and both documents are on the volume. */
async function toTheCapturedState() {
  await fillWhatCreateNeeds()
  await captureBothDocuments()
  await waitFor(() =>
    expect(
      callsTo('POST', /^\/api\/onboarding$/).length,
      'no draft was created — POST /api/onboarding never went out, so the documents were ' +
        'uploaded against a person who does not exist',
    ).toBeGreaterThan(0),
  )
}

/** Step 2: the OCR reading is on screen. */
async function toTheOcrStep() {
  await toTheCapturedState()
  next()
  await waitFor(() =>
    expect(
      callsTo('POST', /\/ocr$/).length,
      'no OCR was requested for the uploaded id — step 2 is rendering the module-level OCR_FIELDS',
    ).toBeGreaterThan(0),
  )
}

/** The row of the OCR panel that carries one suggested field. */
function ocrRow(label: RegExp): HTMLElement {
  const row = ownerOf(label, 'button') ?? ownerOf(label, 'input')
  if (!row) throw new Error(`the OCR panel has no row for ${label.source}`)
  return row
}

/**
 * Overwrite one suggested field. The approved layout puts a «تصحيح» control on each row
 * that swaps the value for an input and a «تأكيد» control that puts it back; the helper
 * keeps that mechanic out of the tests so they read as statements about behaviour, and
 * tolerates a layout that simply leaves the input there.
 */
function correct(label: RegExp, value: string) {
  const row = ocrRow(label)
  const [edit] = within(row).queryAllByRole('button', { name: /تصحيح|تعديل/ })
  if (edit) fireEvent.click(edit)
  const input = ocrRow(label).querySelector('input')
  if (!input) {
    throw new Error(
      `the ${label.source} row has no input — an OCR suggestion the engineer cannot ` +
        'overwrite is a machine reaching a verdict (INV-8)',
    )
  }
  fireEvent.change(input, { target: { value } })
  const [confirm] = within(ocrRow(label)).queryAllByRole('button', { name: /تأكيد|حفظ/ })
  if (confirm) fireEvent.click(confirm)
}

/**
 * Press the step's primary action and wait for the screen to answer.
 *
 * The wait is on the rendered text changing rather than on a particular request,
 * because a step transition that has to survive a `PUT` in flight is exactly where a
 * wizard driven by synchronous clicks reads the step before last.
 */
async function tapForward() {
  const before = pageText()
  fireEvent.click(primaryAction())
  await waitFor(() => {
    if (pageText() === before) throw new Error('the primary action changed nothing on screen')
  })
}

/** Walk forward until the primary action is the submission itself (step 4). */
async function toTheApprovalStep() {
  await toTheOcrStep()
  await waitFor(() => expect(screen.getAllByText(NAME_ON_THE_ID).length).toBeGreaterThan(0))
  for (let hop = 0; hop < 4; hop += 1) {
    if (/إرسال/.test(primaryAction().textContent ?? '')) return
    await tapForward()
  }
  throw new Error(
    'E-7 never reached the step whose primary action is «إرسال للاعتماد» — the four steps ' +
      'of spec §5 are kept, and the fourth is where HR answers',
  )
}

/** Step 3 → step 4 → the submit itself. */
async function submitTheDraft() {
  await toTheApprovalStep()
  fireEvent.click(primaryAction())
  await waitFor(() =>
    expect(
      callsTo('POST', /\/submit$/).length,
      'the primary action on the last step sent nothing — «إرسال للاعتماد» is local state',
    ).toBeGreaterThan(0),
  )
}

/**
 * Answer whatever reason prompt the sensitive action opens (PD-44). The LAST textbox is
 * taken because a dialog renders after the page beneath it and step 4 already owns a
 * «ملاحظة للمعتمِد» field; passing `null` answers nothing, which is the refusal case.
 */
function answerReasonPrompt(reason: string | null) {
  if (reason !== null) {
    const boxes = screen.queryAllByRole('textbox')
    const field = boxes[boxes.length - 1]
    if (field) fireEvent.change(field, { target: { value: reason } })
  }
  const [confirm] = screen.queryAllByRole('button', { name: /^(تأكيد|تنفيذ|إرسال الرفض)/ })
  if (confirm) fireEvent.click(confirm)
}

// ── DS-54: the tablet in the sun ────────────────────────────────────────────

/**
 * The rendered height of a target in px, or `null` when the class list does not declare
 * one. There is no layout in jsdom, so the declaration is the only observable — and it is
 * the right one to read: `Button touch` renders `min-h-[44px]`, `IconButton touch`
 * renders `h-11`, and a control that declares neither is one somebody forgot to pass
 * `touch` to.
 */
function declaredTargetHeight(element: Element): number | null {
  const classes = element.getAttribute('class') ?? ''
  const arbitrary = /(?:^|\s)(?:min-)?h-\[(\d+)px\]/.exec(classes)
  if (arbitrary?.[1]) return Number(arbitrary[1])
  const scale = /(?:^|\s)(?:min-)?h-(\d+)(?:\s|$)/.exec(classes)
  if (scale?.[1]) return Number(scale[1]) * 4 // tailwind's 4px scale: h-11 is 44px
  return null
}

const TOUCH_MIN_PX = 44

function tooSmallToTapOn(): string[] {
  return Array.from(document.querySelectorAll('button, select'))
    .filter((element) => {
      const declared = declaredTargetHeight(element)
      return declared === null || declared < TOUCH_MIN_PX
    })
    .map((element) => `«${(element.textContent ?? '').trim().slice(0, 40) || element.tagName}»`)
}

// ── step 1: the draft is a row on the server before anything is photographed ─

describe('the draft is created on the server, not in the wizard', () => {
  it('BD-B09 · shows same-name candidates and requires an explicit new-person decision', async () => {
    serveTheWholeFlow()
    serve('GET', /^\/api\/onboarding\/candidates\?/, {
      body: listOf([{
        id: '01EXISTINGPERSON00000001',
        name_ar: NAME_AS_HEARD,
        master_job_number: '82402',
        status: 'active',
      }]),
    })
    mount()
    await fillWhatCreateNeeds()
    beginRegistration()

    expect(await screen.findByText('82402')).toBeTruthy()
    expect(callsTo('POST', /^\/api\/onboarding$/)).toHaveLength(0)
    fireEvent.click(screen.getByRole('button', { name: 'متابعة كشخص جديد' }))
    await waitFor(() => expect(callsTo('POST', /^\/api\/onboarding$/)).toHaveLength(1))
    const [create] = callsTo('POST', /^\/api\/onboarding$/)
    expect(createOnboardingSchema.parse(jsonBody(create!.init)).name_ar).toBe(NAME_AS_HEARD)
  })

  it('posts the three fields createOnboardingSchema cannot do without', async () => {
    serveTheWholeFlow()
    mount()

    await fillWhatCreateNeeds()
    beginRegistration()

    const [create] = await waitFor(() => {
      const posts = callsTo('POST', /^\/api\/onboarding$/)
      if (posts.length === 0) {
        throw new Error(
          'E-7 never called POST /api/onboarding — the four steps are still useState, and a ' +
            'photograph has nowhere to be uploaded to',
        )
      }
      return posts
    })

    const body = jsonBody(create?.init ?? {})
    // `site_id`, `name_ar` and `hire_date` are the three the schema requires. The hire
    // date is required although almost nothing else is, and case A10 is why: the Tadamon
    // sheets kept it INSIDE the name string, so nobody could compute end of service. It
    // crosses the wire as `yyyy-MM-dd` however the field displays it — `dateString`
    // accepts nothing else, and «03/09/2026» is a 422.
    expect(body['site_id'], 'the draft was created with no site').toBe(SITE_CHOSEN)
    expect(String(body['name_ar'] ?? '').trim().length, 'the draft was created with no name')
      .toBeGreaterThan(0)
    expect(
      String(body['hire_date'] ?? ''),
      'the hire date is not a yyyy-MM-dd string — the API answers 422 and the man has no ' +
        'end-of-service date anybody can compute (case A10)',
    ).toMatch(/^\d{4}-\d{2}-\d{2}$/)

    // A double tap on a bad connection must not produce two men to merge later.
    expect(
      headerOf(create?.init ?? {}, 'Idempotency-Key'),
      'the create carries no Idempotency-Key (CONVENTIONS §4)',
    ).toBeTruthy()
  })

  it('has no trace of the prototype fixture left in it', async () => {
    serveTheWholeFlow()
    mount()
    await toTheCapturedState()
    next()
    next()

    // `TMP-2026-04871` is a number nobody can look up: there is no provisional-number
    // column anywhere in `0104_person_adjacent.sql`, and a draft is identified by its id
    // and its person id. `APPROVERS` is worse — it is a routing choice read off the
    // seeded `USERS` list, and `POST /onboarding/{id}/submit` takes NO BODY, so whoever
    // the engineer picks is discarded on the way out. CONVENTIONS §6 says a wired screen
    // DELETES its fake-data fallback rather than commenting it out, and this is why.
    expect(
      screen.queryAllByText(/TMP-\d{4}-\d+/),
      'the fabricated provisional number is still on screen',
    ).toHaveLength(0)
    expect(
      screen.queryAllByText(/ريم الشوابكة|سامي العبادي/),
      'the seeded approver roster is still being offered — nothing carries that choice to the server',
    ).toHaveLength(0)
    expect(pageText(), 'the hard-coded submission timestamp is still rendered').not.toContain(
      '26/08/2026',
    )
  })

  it('does not upload against a draft the server refused to create', async () => {
    serveTheWholeFlow()
    serve('POST', /^\/api\/onboarding$/, { status: 422, body: HIRE_DATE_REQUIRED })
    mount()

    await fillWhatCreateNeeds()
    beginRegistration()

    // The refusal is the user's to read, in his own language. A create that fails
    // silently leaves a tile that looks captured over a draft that does not exist —
    // and the engineer finds out at the end of the day, off site.
    await waitFor(() =>
      expect(
        screen.getAllByText(HIRE_DATE_REQUIRED.message_ar).length,
        'the 422 came back and the engineer was not told what it said',
      ).toBeGreaterThan(0),
    )
    expect(
      callsTo('POST', /\/documents$/),
      'a photograph was uploaded although no draft exists to hang it off',
    ).toHaveLength(0)
  })
})

// ── photographing a document (gate.md §3.7, first clause) ───────────────────

describe('photographing a document', () => {
  it('posts the bytes as multipart with the kind the tile stands for', async () => {
    serveTheWholeFlow()
    mount()
    await toTheCapturedState()

    const [upload] = callsTo('POST', /\/documents$/)
    expect(upload?.url).toBe(`/api/onboarding/${DRAFT}/documents`)

    // `POST /onboarding/{id}/documents` is multipart: `FileInterceptor('file')` reads the
    // part named `file` and `uploadDocumentSchema` reads `kind` beside it. A body that
    // went through `JSON.stringify` is `{}` — a File has no enumerable properties — so a
    // client that reuses the JSON `api.post()` here uploads an empty document and gets a
    // 200 for it.
    const form = formBody(upload?.init ?? {})
    expect(
      form,
      'the upload body is not FormData — a photograph cannot cross the wire as JSON',
    ).toBeTruthy()
    expect(form?.get('file'), 'the multipart part is not named «file»').toBeInstanceOf(File)
    expect(
      form?.get('kind'),
      'the upload does not say which kind of document it is; `kind` is a required field of ' +
        'uploadDocumentSchema and its enum has no default',
    ).toBe('id_passport')

    // The boundary is the browser's to choose. A hand-set content-type produces a part
    // the server cannot split.
    expect(
      headerOf(upload?.init ?? {}, 'content-type') ?? '',
      'the upload declares a JSON content type',
    ).not.toMatch(/application\/json/)
    expect(headerOf(upload?.init ?? {}, 'Idempotency-Key')).toBeTruthy()

    // Both photographs hang off ONE draft. A create per upload is two people for one man,
    // and the second one is invisible until somebody counts heads on site.
    expect(
      callsTo('POST', /^\/api\/onboarding$/),
      'each photograph created its own draft — that is two persons for one man',
    ).toHaveLength(1)
  })

  it('says so when the server refuses the file, and does not mark the tile captured', async () => {
    serveTheWholeFlow()
    serve('POST', new RegExp(`^/api/onboarding/${DRAFT}/documents$`), {
      status: 422,
      body: DOCUMENT_NOT_ACCEPTED,
    })
    mount()

    await fillWhatCreateNeeds()
    capture(/الهوية/, photograph('scan.zip', 'application/zip'))

    // spec §7 and `assertUploadable`: image and PDF only, 10 MB. The refusal is checked
    // before a byte reaches the volume, so there is nothing stored — and a tile that goes
    // green anyway tells the engineer he is done.
    await waitFor(() =>
      expect(
        screen.getAllByText(/الوثيقة غير مقبولة|يُقبل من الوثائق الصور وملفات PDF فقط/).length,
        'the upload was refused and the tile said nothing',
      ).toBeGreaterThan(0),
    )
    expect(
      pageText(),
      'the tile reports a photograph the ObjectStore refused to store',
    ).not.toMatch(/تم الالتقاط/)
  })
})

// ── the OCR assist fills the form and decides nothing (INV-8) ───────────────

describe('the OCR assist fills the form and decides nothing', () => {
  it('reads the document the upload returned, not one the client invented', async () => {
    serveTheWholeFlow()
    mount()
    await toTheOcrStep()

    const [ocr] = callsTo('POST', /\/ocr$/)
    expect(ocr?.url).toBe(`/api/onboarding/${DRAFT}/ocr`)

    // `ocr()` refuses a document belonging to another person with a 422, and the id it
    // checks is `person_document.id` — the server's ULID, minted by the upload. A client
    // that sends a local index, a filename or the tile's own key has asked the server to
    // read a document that does not exist.
    expect(
      jsonBody(ocr?.init ?? {})['document_id'],
      'the OCR request does not name the document POST …/documents returned',
    ).toBe(DOC_ID_CARD)
    expect(headerOf(ocr?.init ?? {}, 'Idempotency-Key')).toBeTruthy()
  })

  it('shows the reading the server sent, and only the fields it sent', async () => {
    serveTheWholeFlow()
    mount()
    await toTheOcrStep()

    // The four values below are this fixture's, not the stub's — `onboarding.ocr.ts`
    // deliberately returns the prototype's own «خالد سعيد الطراونة» / `9911234567`, which
    // is exactly what `OCR_DEFAULTS` in the page already renders. Asserting those would
    // pass against the constant this task exists to delete.
    await waitFor(() => expect(screen.getAllByText(NAME_ON_THE_ID).length).toBeGreaterThan(0))
    expect(screen.getAllByText('9861027744').length).toBeGreaterThan(0)
    expect(screen.getAllByText('مصري').length).toBeGreaterThan(0)

    // `OCR_SUGGESTION_FIELDS` has four members. «رقم الوثيقة» and «تاريخ انتهاء الوثيقة»
    // are readings no provider in this phase produces, and «المهنة المقترحة» is a verdict
    // wearing a suggestion's clothes: a machine proposing what a man does for a living,
    // at 57 % confidence, on the screen that decides what he is paid.
    expect(
      screen.queryAllByText(/المهنة المقترحة/),
      'the screen still offers a machine-suggested profession — INV-8 forbids the machine a verdict',
    ).toHaveLength(0)
    expect(screen.queryAllByText('P-2245981'), 'a prototype document number is still rendered')
      .toHaveLength(0)

    // DS-11 / DS-51: a national id is digits inside an Arabic page and stays monospace
    // and LTR-isolated, whether the class lands on the span or on the cell around it.
    const [nationalId] = screen.getAllByText('9861027744')
    expect(
      nationalId?.closest('.num'),
      'the national id is not rendering through .num',
    ).toBeTruthy()
  })

  it('shows the confidence the server sent and flags the weak reading as weak', async () => {
    serveTheWholeFlow()
    serve('POST', new RegExp(`^/api/onboarding/${DRAFT}/ocr$`), { body: OCR_WITH_A_WEAK_READING })
    mount()
    await toTheOcrStep()

    // `confidence` exists so E-7 can make the engineer confirm a weak reading before it
    // becomes a person's national id (`ocrSuggestionSchema`'s own comment). The prototype
    // computes its «N حقل بثقة منخفضة» count from the module-level `OCR_FIELDS` — two,
    // always, whatever any photograph says. Here the server read one field badly, and one
    // is what the engineer must be told to look at.
    await waitFor(() => expect(screen.getAllByText(/41/).length).toBeGreaterThan(0))
    const text = pageText()
    expect(text, 'the weak-reading warning is not counting the server\'s confidences').toMatch(
      /1 حقل[^0-9]{0,40}ثقة منخفضة/,
    )
    expect(text, 'the prototype\'s fixed two-weak-fields count is still being shown').not.toMatch(
      /[2-7] حقل[^0-9]{0,40}ثقة منخفضة/,
    )
  })

  it('writes nothing from a suggestion until the engineer has acted on it', async () => {
    serveTheWholeFlow()
    mount()
    await toTheOcrStep()
    await waitFor(() => expect(screen.getAllByText(NAME_ON_THE_ID).length).toBeGreaterThan(0))

    // INV-8, the whole of it. `ocr()` stores the suggestions on the draft and on the
    // document and writes NOT ONE person column from either; `accepted` stays false until
    // a human confirms the reading. A screen that PUTs the suggestions back the moment
    // they arrive has completed the loop the server refused to close — and the audit trail
    // then says a person's national id was set by nobody.
    expect(
      callsTo('PUT', /^\/api\/onboarding\//),
      'the suggestions were written back to the draft with no human behind them (INV-8)',
    ).toHaveLength(0)
    expect(
      callsTo('POST', /\/submit$/),
      'the reading arrived and the draft submitted itself',
    ).toHaveLength(0)
  })

  it('sends the engineer\'s correction, never the machine\'s reading', async () => {
    serveTheWholeFlow()
    serve('POST', new RegExp(`^/api/onboarding/${DRAFT}/ocr$`), { body: OCR_WITH_A_WEAK_READING })
    mount()
    await toTheOcrStep()
    await waitFor(() => expect(screen.getAllByText(/9861O27744/).length).toBeGreaterThan(0))

    // The letter O the reader took for a zero is the reason this step exists. The
    // suggestion lands in an EDITABLE field, the engineer standing next to the man
    // overwrites it, and what travels is his value.
    correct(/الرقم الوطني/, CORRECTED_NATIONAL_ID)
    next()

    const [put] = await waitFor(() => {
      const puts = callsTo('PUT', new RegExp(`^/api/onboarding/${DRAFT}$`))
      if (puts.length === 0) {
        throw new Error(
          'the corrections never reached PUT /api/onboarding/{id} — the engineer edited a ' +
            'local useState and the person still carries whatever the machine read',
        )
      }
      return puts
    })

    const body = jsonBody(put?.init ?? {})
    expect(body['national_id'], 'the machine\'s reading was sent instead of the correction').toBe(
      CORRECTED_NATIONAL_ID,
    )
    expect(headerOf(put?.init ?? {}, 'Idempotency-Key')).toBeTruthy()
  })

  it('sends a date as yyyy-MM-dd whatever the field displays', async () => {
    serveTheWholeFlow()
    mount()
    await toTheOcrStep()
    await waitFor(() => expect(screen.getAllByText(NAME_ON_THE_ID).length).toBeGreaterThan(0))

    correct(/الرقم الوطني/, CORRECTED_NATIONAL_ID)
    next()

    const [put] = await waitFor(() => {
      const puts = callsTo('PUT', new RegExp(`^/api/onboarding/${DRAFT}$`))
      if (puts.length === 0) throw new Error('no corrections were sent')
      return puts
    })

    // `dateString` is `yyyy-MM-dd` and nothing else, in both directions: the stub
    // normalises `14/03/1996` to `1996-03-14` on the way out precisely because the value
    // is destined for that schema the moment the engineer accepts it. A screen that
    // displays «02/11/1986» to a human and then sends that string back gets a 422 on a
    // field the engineer never touched.
    const body = jsonBody(put?.init ?? {})
    for (const key of ['birth_date', 'hire_date']) {
      const value = body[key]
      if (value === undefined || value === null) continue
      expect(String(value), `${key} was sent in the display format, not as yyyy-MM-dd`).toMatch(
        /^\d{4}-\d{2}-\d{2}$/,
      )
    }
  })
})

// ── the temporary file (spec §2.4: a draft is not an employee) ──────────────

describe('the temporary file', () => {
  it('carries the site to the server and nothing the schema has no field for', async () => {
    serveTheWholeFlow()
    mount()
    await toTheOcrStep()
    await waitFor(() => expect(screen.getAllByText(NAME_ON_THE_ID).length).toBeGreaterThan(0))
    await tapForward() // → the temporary file

    setValue(controlFor(/الموقع/, 'select'), SITE_CHOSEN)
    await tapForward() // → the approval step

    const [put] = await waitFor(() => {
      const puts = callsTo('PUT', new RegExp(`^/api/onboarding/${DRAFT}$`))
      if (puts.length === 0) throw new Error('the temporary file sent no corrections at all')
      return puts
    })

    const body = jsonBody(put?.init ?? {})
    if (body['site_id'] !== undefined) expect(body['site_id']).toBe(SITE_CHOSEN)

    // `updateOnboardingSchema` is `createOnboardingSchema.partial()` — nine keys, and a
    // department, a job title and an attendance type are not among them. They belong to
    // the employment contract, which a draft person may not hold at all (the 0106
    // trigger). `zodBody` uses a non-strict object, so an extra key is STRIPPED IN
    // SILENCE: the engineer picks «فني سقايل — درجة 2», the screen says saved, and
    // nothing anywhere recorded it. Either the control carries its value to a field the
    // API has, or it does not claim to save.
    const carried = new Set([
      'site_id',
      'name_ar',
      'name_en',
      'national_id',
      'passport_no',
      'nationality_id',
      'birth_date',
      'hire_date',
      'phone',
    ])
    const dropped = Object.keys(body).filter((key) => !carried.has(key))
    expect(
      dropped,
      `the update sends ${dropped.join(', ')}, which updateOnboardingSchema strips in silence`,
    ).toHaveLength(0)
  })
})

// ── submit (gate.md §3.7, second clause) ───────────────────────────────────

describe('submit', () => {
  it('posts an empty body and shows the status the server came back with', async () => {
    serveTheWholeFlow()
    mount()
    await submitTheDraft()

    const [submit] = callsTo('POST', /\/submit$/)
    expect(submit?.url).toBe(`/api/onboarding/${DRAFT}/submit`)

    // `submitOnboardingSchema` is `z.strictObject({})` — no body. The draft's own fields
    // ARE the payload, and the schema is strict so a client that sends them here learns
    // they were ignored rather than believing it saved an edit. Sending the form again on
    // submit is how the last correction silently wins over the one before it.
    expect(
      Object.keys(jsonBody(submit?.init ?? {})),
      'the submit carries a body; POST /submit is a strict empty object and answers 422',
    ).toHaveLength(0)
    expect(headerOf(submit?.init ?? {}, 'Idempotency-Key')).toBeTruthy()

    // The status and the timestamp are the server's. The prototype prints a fixed
    // «26/08/2026 — 11:42 ص» for every registration ever made.
    await waitFor(() =>
      expect(
        pageText(),
        'the submission time on screen is not the submitted_at the server returned',
      ).toContain('03/09/2026'),
    )
  })

  it('does not call him an employee, and offers no job number before HR has approved', async () => {
    serveTheWholeFlow()
    mount()
    await submitTheDraft()

    // spec §2.4 and the 0106 trigger: a `draft` person has no master job number, cannot
    // hold an `employment_contract` and phase 5 will refuse to pay him. Approval is what
    // moves both. A screen that shows a number here — even a temporary one shaped like a
    // job number — has told a site engineer he has an employee.
    expect(
      screen.queryAllByText(MASTER_JOB_NUMBER),
      'a job number is on screen before anybody approved the draft',
    ).toHaveLength(0)
    expect(
      pageText(),
      'the temporary file does not say the man is not yet an employee',
    ).toMatch(/ليس موظف|لا يحمل عقد|مؤقت/)
  })
})

// ── approval and rejection (gate.md §3.7, third clause · PD-44) ─────────────

describe('HR approval', () => {
  it('posts to /approve and renders the master job number the server minted', async () => {
    serveTheWholeFlow()
    mount()
    await submitTheDraft()

    fireEvent.click(
      button(
        /^(اعتماد|موافقة)/,
        'E-7 has no approve control — gate.md §3.7 ends "as HR approve it → the person gets ' +
          'a job number", and «الاعتماد» is this screen\'s own fourth step',
      ),
    )

    const [approve] = await waitFor(() => {
      const posts = callsTo('POST', /\/approve$/)
      if (posts.length === 0) throw new Error('the approve control sent nothing')
      return posts
    })
    expect(approve?.url).toBe(`/api/onboarding/${DRAFT}/approve`)
    // `approveOnboardingSchema` is strict and empty: the job number is not the caller's to
    // choose, and a job number the caller could name is a job number two callers can name.
    expect(Object.keys(jsonBody(approve?.init ?? {}))).toHaveLength(0)
    expect(headerOf(approve?.init ?? {}, 'Idempotency-Key')).toBeTruthy()

    // `OnboardingApproval` is camelCase — `masterJobNumber`, not `master_job_number` —
    // because it is a service type and not a Zod schema. A client that guesses the other
    // spelling renders an empty job number for a man who has one.
    const [number] = await waitFor(() => {
      const found = screen.getAllByText(MASTER_JOB_NUMBER)
      if (found.length === 0) {
        throw new Error(
          'the master job number the approval returned is not on screen — it is the one ' +
            'thing gate.md §3.7 asks the reviewer to see',
        )
      }
      return found
    })
    // DS-11 / DS-51: a job number is the LTR monospace string a payroll accountant reads
    // back over a phone, never Arabic body text.
    expect(number?.closest('.num'), 'the job number is not rendering through .num').toBeTruthy()
  })

  it('refuses to reject without a reason, and carries the one it is given (PD-44)', async () => {
    serveTheWholeFlow()
    mount()
    await submitTheDraft()

    fireEvent.click(
      button(
        /^رفض/,
        'E-7 offers no way to reject a draft — spec §2.4 gives HR two answers, and the ' +
          'engineer on the far end needs to know what to photograph again',
      ),
    )

    // §5.8 lists onboarding rejection among the sensitive actions, and «mandatory» here
    // means more than a non-empty string: `requireReason` trims before it measures,
    // because a single space satisfies `min(3)` once padded and tells the man on site
    // exactly as much as nothing does.
    answerReasonPrompt(null)
    expect(
      callsTo('POST', /\/reject$/),
      'a rejection with no reason was sent; the server answers 422 ReasonRequired and the ' +
        'engineer is told only that something failed',
    ).toHaveLength(0)

    answerReasonPrompt(REJECTION_REASON)
    const [reject] = await waitFor(() => {
      const posts = callsTo('POST', /\/reject$/)
      if (posts.length === 0) throw new Error('the rejection was never sent, reason and all')
      return posts
    })
    expect(reject?.url).toBe(`/api/onboarding/${DRAFT}/reject`)
    expect(jsonBody(reject?.init ?? {})['reason']).toBe(REJECTION_REASON)
    expect(headerOf(reject?.init ?? {}, 'Idempotency-Key')).toBeTruthy()
  })

  it('shows the API\'s Arabic message when the server refuses the rejection', async () => {
    serveTheWholeFlow()
    serve('POST', new RegExp(`^/api/onboarding/${DRAFT}/reject$`), {
      status: 422,
      body: REASON_REQUIRED,
    })
    mount()
    await submitTheDraft()

    fireEvent.click(button(/^رفض/, 'E-7 offers no way to reject a draft'))
    answerReasonPrompt('...')

    // The client guardrail and the server guardrail are not the same guardrail, and the
    // server's is the one that holds. Whatever the screen thought it had collected, the
    // refusal it gets back is what the user has to read — losing it to a generic «حدث
    // خطأ» is how a field engineer re-taps the same button for ten minutes.
    await waitFor(() =>
      expect(
        screen.getAllByText(REASON_REQUIRED.message_ar).length,
        'the 422 came back and the user was not told what it said',
      ).toBeGreaterThan(0),
    )
  })
})

// ── the tablet in the field (DS-54 · spec §5's offline bullet) ──────────────

describe('the tablet in the field', () => {
  it('disables submit while the device is offline and says queueing is phase 3', async () => {
    serveTheWholeFlow()
    setOnline(false)
    mount()

    // spec §5: «an offline banner (`navigator.onLine`) disables submit and explains
    // queueing arrives in phase 3». There is no outbox yet — `POST /api/sync/outbox` is
    // phase 3's — so the only honest thing this screen can do with a submission it cannot
    // send is refuse to accept it.
    await waitFor(() =>
      expect(
        pageText(),
        'the offline banner does not say when queueing arrives; a banner that says only ' +
          '«لا يوجد اتصال» leaves the engineer waiting for a sync that is not coming',
      ).toMatch(/المرحلة (الثالثة|3)|phase 3/i),
    )

    const primary = primaryAction()
    expect(
      primary.disabled,
      'the primary action is live with no network behind it',
    ).toBe(true)

    fireEvent.click(primary)
    expect(
      calls.filter((call) => call.method !== 'GET'),
      'a mutation was attempted offline — it fails as a NetworkError, and a screen that ' +
        'swallows that has silently thrown away the registration',
    ).toHaveLength(0)
  })

  it('promises no local queue while online, because there is none', async () => {
    serveTheWholeFlow()
    mount()
    await waitFor(() => expect(screen.queryAllByRole('button').length).toBeGreaterThan(0))

    // The prototype's banner reads «يُحفظ محلياً على الجهاز فوراً ويُزامَن تلقائياً مع
    // الخادم عند توفر الشبكة». Phase 1 does neither: there is no local store and no
    // sync endpoint until phase 3. It is the one sentence on this screen that a site
    // engineer would act on — he walks out of coverage believing the tablet is holding
    // his registrations.
    expect(
      pageText(),
      'the screen still promises automatic local save and sync, which phase 1 does not have',
    ).not.toMatch(/يُزامَن تلقائياً|يُحفظ محلياً/)
    expect(primaryAction().disabled, 'the primary action is dead while the device is online')
      .toBe(false)
  })

  it('keeps every target tappable and the primary action a touch control (DS-54)', async () => {
    serveTheWholeFlow()
    mount()
    await toTheOcrStep()
    await waitFor(() => expect(screen.getAllByText(NAME_ON_THE_ID).length).toBeGreaterThan(0))

    // `device: 'touch'` in the registry is a promise about a glove on a tablet in the sun:
    // ≥44 px targets and a `text-sm` base (`app/AGENTS.md`, DS-54). The per-row «تصحيح»
    // control the OCR step adds is exactly the kind that gets added as a bare 28 px
    // `IconButton` because that is the default.
    const small = tooSmallToTapOn()
    expect(
      small,
      `these controls declare no ≥44px target: ${small.join(', ')} — pass \`touch\` to ` +
        'Button / IconButton / Select rather than sizing them by hand',
    ).toHaveLength(0)

    const primary = primaryAction()
    expect(
      primary.getAttribute('class') ?? '',
      'the primary action is not a `touch` Button — DS-54 asks for text-sm on this screen',
    ).toContain('text-sm')

    // One primary action per view. The step rail's active chip carries the same blue as a
    // primary button and is excluded by name; what is left is the single thing the
    // engineer is meant to press next.
    const stepLabels = /التقاط صور الوثائق|مساعدة OCR|الملف المؤقت|الاعتماد/
    const primaries = screen
      .queryAllByRole('button')
      .filter((element) => (element.getAttribute('class') ?? '').includes('bg-blue-6'))
      .filter((element) => !stepLabels.test(element.textContent ?? ''))
    expect(
      primaries.length,
      'the view offers more than one primary action; DS-54 allows one',
    ).toBeLessThanOrEqual(1)
  })
})

// ── the permissions that split E-7's two audiences (identity.onboarding.*) ───

/**
 * HR's pending-approval queue and the engineer's capture flow behind one route: the
 * grants decide which the user opens on. `me` is mocked per case precisely because
 * the SCREEN's behaviour is the thing under test — the route's own permission
 * (`identity.onboarding.read`) lets both in, and only the action grants differ.
 */

/** The queue row that carries a given name. */
function queueRowFor(name: string): HTMLButtonElement {
  const label = screen.getAllByText(name).find((el) => el.closest('button'))
  if (!label) throw new Error(`no queue row carries «${name}» — the queue is not reading the API`)
  return label.closest('button') as HTMLButtonElement
}

describe('the permission decides which view E-7 opens on', () => {
  it('shows HR the submitted draft with its name, site and submitted time', async () => {
    serveReview()
    serve('GET', /^\/api\/onboarding\?.*status=submitted/, { body: listOf([SUBMITTED_ROW]) })
    mount()

    await waitFor(() =>
      expect(
        screen.queryAllByText(NAME_ON_THE_ID).length,
        'HR never saw the submitted row — the queue is not reading GET /api/onboarding?status=submitted',
      ).toBeGreaterThan(0),
    )
    expect(
      callsTo('GET', /^\/api\/onboarding\?.*status=submitted/).length,
      'the queue asked for the wrong status: only `submitted` rows are HR\'s to answer',
    ).toBeGreaterThan(0)
    // The site NAME comes from GET /api/sites by the row's site_id — NOT from a draft
    // column that does not exist (`onboardingDraftSchema` carries `site_id` only).
    expect(screen.getAllByText('سمنترا').length, 'the queue row shows an id where a site name belongs').toBeGreaterThan(0)
    expect(pageText(), 'the submitted date-time the server sent is not on the row').toContain('03/09/2026')
    expect(pageText(), 'the queue never states how many registrations it holds (INV-9)').toMatch(/من أصل/)
    expect(
      screen.queryAllByRole('button', { name: /^تصحيح وإعادة الإرسال$/ }),
      'HR was shown the rejected-draft correction path while reviewing a submitted draft',
    ).toHaveLength(0)
  })

  it('shows the engineer the capture flow and never asks for the queue', async () => {
    serveTheWholeFlow()
    mount()

    await waitFor(() =>
      expect(
        screen.getAllByText('الاسم الكامل').length,
        'the engineer did not get the capture flow — the queue is being shown to a user without approve',
      ).toBeGreaterThan(0),
    )
    expect(screen.queryAllByText('بانتظار الاعتماد'), 'a queue card is on screen for a user without approve').toHaveLength(0)
    await settle()
    expect(
      callsTo('GET', /status=submitted/),
      'the queue was fetched for a user without identity.onboarding.approve',
    ).toHaveLength(0)
  })
})

describe('the ?draft= deep link', () => {
  it('opens the review view when a queue row is clicked, and records the id in the URL', async () => {
    serveReview()
    serve('GET', /^\/api\/onboarding\?.*status=submitted/, { body: listOf([SUBMITTED_ROW]) })
    mountAt(E7.path)

    fireEvent.click(await waitFor(() => queueRowFor(NAME_ON_THE_ID)))

    await waitFor(() =>
      expect(
        lastLocation,
        'clicking a queue row did not put `?draft=` into the URL — a refresh would lose the draft',
      ).toContain(`draft=${DRAFT}`),
    )
    await waitFor(() =>
      expect(
        callsTo('GET', new RegExp(`^/api/onboarding/${DRAFT}$`)).length,
        'the review view opened without loading the draft from GET /api/onboarding/{id}',
      ).toBeGreaterThan(0),
    )
    expect(
      screen.queryAllByRole('button', { name: /^اعتماد/ }).length,
      'HR opened a submitted draft and has no approve control',
    ).toBeGreaterThan(0)
  })

  it('loads the draft and its documents on a cold mount, and keeps it open on a refresh', async () => {
    serveReview()
    mountAt(`${E7.path}?draft=${DRAFT}`)

    await waitFor(() =>
      expect(
        callsTo('GET', new RegExp(`^/api/onboarding/${DRAFT}$`)).length,
        'mounting at `?draft=` never called GET /api/onboarding/{id}',
      ).toBeGreaterThan(0),
    )
    await waitFor(() =>
      expect(
        callsTo('GET', new RegExp(`^/api/persons/${PERSON}/documents`)).length,
        'the review view never loaded the draft person\'s documents',
      ).toBeGreaterThan(0),
    )
    await waitFor(() =>
      expect(screen.queryAllByText(NAME_ON_THE_ID).length, 'the deep-linked draft is not on screen').toBeGreaterThan(0),
    )

    // A refresh: a brand-new mount at the same URL. The URL is the source of truth, so
    // the draft opens again with no prior interaction in this session.
    cleanup()
    mountAt(`${E7.path}?draft=${DRAFT}`)
    await waitFor(() =>
      expect(screen.queryAllByText(NAME_ON_THE_ID).length, 'a refresh lost the deep-linked draft').toBeGreaterThan(0),
    )
  })

  it('offers no action to a user without identity.onboarding.approve, and sends no approval', async () => {
    serveReview({ me: ME_ENGINEER })
    mountAt(`${E7.path}?draft=${DRAFT}`)

    await waitFor(() =>
      expect(screen.queryAllByText(NAME_ON_THE_ID).length, 'the deep-linked draft is not on screen').toBeGreaterThan(0),
    )
    expect(
      screen.queryAllByRole('button', { name: /اعتماد|رفض/ }).length,
      'a user without the grant was shown an approve/reject control — the button would 403',
    ).toBe(0)
    expect(
      screen.queryAllByRole('button', { name: /^تصحيح وإعادة الإرسال$/ }),
      'a submitted draft was shown the rejected-draft correction path',
    ).toHaveLength(0)
    expect(
      screen.queryAllByRole('button', { name: /^(التالي|إرسال للاعتماد)$/ }),
      'a submitted draft was not read-only',
    ).toHaveLength(0)
    await settle()
    expect(callsTo('POST', /\/approve$/), 'an approval was sent by a user without the grant').toHaveLength(0)
    expect(callsTo('POST', /\/reject$/), 'a rejection was sent by a user without the grant').toHaveLength(0)
  })

  it('after an approval the queue row is gone and the review carries the new status', async () => {
    let served = false
    serveReview()
    serve('GET', /^\/api\/onboarding\?.*status=submitted/, () => {
      const body = served ? listOf([]) : listOf([SUBMITTED_ROW])
      served = true
      return { body }
    })
    serve('POST', new RegExp(`^/api/onboarding/${DRAFT}/approve$`), { body: APPROVAL })
    mountAt(E7.path)

    fireEvent.click(await waitFor(() => queueRowFor(NAME_ON_THE_ID)))
    await waitFor(() => expect(callsTo('GET', new RegExp(`^/api/onboarding/${DRAFT}$`)).length).toBeGreaterThan(0))
    fireEvent.click(await waitFor(() => screen.getByRole('button', { name: /^اعتماد/ })))
    await waitFor(() => expect(callsTo('POST', /\/approve$/).length).toBeGreaterThan(0))

    await waitFor(() =>
      expect(
        screen.queryAllByText(MASTER_JOB_NUMBER).length,
        'the approved review did not render the master job number the server minted',
      ).toBeGreaterThan(0),
    )

    fireEvent.click(screen.getByRole('button', { name: /العودة إلى قائمة الانتظار/ }))
    await waitFor(() => expect(lastLocation, 'the way back did not clear `?draft=`').not.toContain('draft='))
    await waitFor(() =>
      expect(
        screen.queryAllByText('لا توجد تسجيلات بانتظار الاعتماد').length,
        'the approved draft is still in the pending queue — the list was not invalidated',
      ).toBeGreaterThan(0),
    )
  })

  it('after a rejection the queue row is gone and the review shows the reason', async () => {
    let served = false
    serveReview()
    serve('GET', /^\/api\/onboarding\?.*status=submitted/, () => {
      const body = served ? listOf([]) : listOf([SUBMITTED_ROW])
      served = true
      return { body }
    })
    serve('POST', new RegExp(`^/api/onboarding/${DRAFT}/reject$`), { body: draftRejected })
    mountAt(E7.path)

    fireEvent.click(await waitFor(() => queueRowFor(NAME_ON_THE_ID)))
    await waitFor(() => expect(callsTo('GET', new RegExp(`^/api/onboarding/${DRAFT}$`)).length).toBeGreaterThan(0))
    fireEvent.click(await waitFor(() => screen.getByRole('button', { name: /^رفض/ })))
    await waitFor(() => expect(screen.getAllByRole('textbox').length).toBeGreaterThan(0))
    answerReasonPrompt(REJECTION_REASON)
    await waitFor(() => expect(callsTo('POST', /\/reject$/).length).toBeGreaterThan(0))

    await waitFor(() =>
      expect(
        pageText(),
        'the rejected review does not show the reason HR gave',
      ).toContain(REJECTION_REASON),
    )

    fireEvent.click(screen.getByRole('button', { name: /العودة إلى قائمة الانتظار/ }))
    await waitFor(() =>
      expect(
        screen.queryAllByText('لا توجد تسجيلات بانتظار الاعتماد').length,
        'the rejected draft is still in the pending queue',
      ).toBeGreaterThan(0),
    )
  })

  it('lets a field user correct and resubmit a rejected draft', async () => {
    const rejected = {
      ...draftRejected,
      person_name_ar: NAME_ON_THE_ID,
      ocr_suggestions: OCR_FROM_THE_ID_CARD,
    }
    serveReview({ me: ME_ENGINEER, draft: rejected })
    serve('PUT', new RegExp(`^/api/onboarding/${DRAFT}$`), { body: rejected })
    serve('POST', new RegExp(`^/api/onboarding/${DRAFT}/submit$`), { body: draftSubmitted })
    mountAt(`${E7.path}?draft=${DRAFT}`)

    await waitFor(() => expect(pageText()).toContain(REJECTION_REASON))
    fireEvent.click(await waitFor(() => button(/^تصحيح وإعادة الإرسال$/, 'a rejected draft offers no correction path')))

    await waitFor(() => expect(screen.queryAllByText('التقاط صور الوثائق').length).toBeGreaterThan(0))
    expect(pageText(), 'the correction wizard hid the HR rejection reason').toContain(REJECTION_REASON)
    next()
    await waitFor(() => expect(screen.getByText(NAME_ON_THE_ID)).toBeTruthy())

    fireEvent.click(screen.getAllByTitle('تصحيح')[0]!)
    fireEvent.change(screen.getByDisplayValue(NAME_ON_THE_ID), { target: { value: NAME_AS_HEARD } })
    fireEvent.click(screen.getByTitle('تأكيد'))
    next()

    const draftPath = new RegExp(`^/api/onboarding/${DRAFT}$`)
    await waitFor(() => expect(callsTo('PUT', draftPath)).toHaveLength(1))
    expect(jsonBody(callsTo('PUT', draftPath)[0]!.init).name_ar).toBe(NAME_AS_HEARD)
    next()
    await waitFor(() => expect(callsTo('PUT', draftPath)).toHaveLength(2))
    next()

    await waitFor(() => expect(callsTo('POST', /\/submit$/)).toHaveLength(1))
    expect(callsTo('POST', /\/submit$/)[0]?.url).toBe(`/api/onboarding/${DRAFT}/submit`)
    await waitFor(() => expect(pageText()).toContain('أُرسل الملف المؤقت للاعتماد'))
  })

  it('a stale link shows a not-found callout and a way back, and an approved draft shows no controls', async () => {
    serveReview()
    serve('GET', new RegExp(`^/api/onboarding/${DRAFT}$`), { status: 404, body: DRAFT_NOT_FOUND })
    mountAt(`${E7.path}?draft=${DRAFT}`)

    await waitFor(() =>
      expect(
        screen.queryAllByText('المسودة غير موجودة أو حُذفت').length,
        'a 404 on GET /api/onboarding/{id} did not say the draft is gone',
      ).toBeGreaterThan(0),
    )
    fireEvent.click(screen.getByRole('button', { name: /العودة إلى قائمة الانتظار/ }))
    await waitFor(() => expect(lastLocation, 'the way back did not clear the dead `?draft=`').not.toContain('draft='))

    // The same URL, but the row is now approved: the data renders, the actions do not.
    cleanup()
    serveReview({ draft: { ...SUBMITTED_ROW, status: 'approved', reviewed_by: HR, reviewed_at: '2026-09-03T13:22:00.000Z' } })
    mountAt(`${E7.path}?draft=${DRAFT}`)
    await waitFor(() => expect(screen.queryAllByText(NAME_ON_THE_ID).length).toBeGreaterThan(0))
    expect(pageText(), 'the approved view does not state that it was approved').toMatch(/اعتُمدت/)
    expect(
      screen.queryAllByRole('button', { name: /اعتماد|رفض/ }).length,
      'an already-approved draft still offers approve/reject controls',
    ).toBe(0)
    expect(
      screen.queryAllByRole('button', { name: /^تصحيح وإعادة الإرسال$/ }),
      'an approved draft offers the rejected-draft correction path',
    ).toHaveLength(0)
    expect(
      screen.queryAllByRole('button', { name: /^(التالي|إرسال للاعتماد)$/ }),
      'an approved draft was not read-only',
    ).toHaveLength(0)
  })

  it('writes ?draft= into the URL when the engineer submits his own draft', async () => {
    serveTheWholeFlow()
    mountAt(E7.path)

    await submitTheDraft()

    await waitFor(() =>
      expect(
        lastLocation,
        'the engineer\'s own submission did not record `?draft=` — a refresh would drop the draft he just sent',
      ).toContain(`draft=${DRAFT}`),
    )
  })
})

describe('an unsent draft survives a reload (E2E-001)', () => {
  const UNSENT_ROW: ApiOnboardingDraft = { ...draftInProgress, person_name_ar: NAME_ON_THE_ID }

  it('writes ?draft= as soon as the draft exists, before anything is submitted', async () => {
    serveTheWholeFlow()
    mountAt(E7.path)

    await toTheCapturedState()

    await waitFor(() =>
      expect(
        lastLocation,
        'the draft exists on the server but the URL does not name it — a reload loses it',
      ).toContain(`draft=${DRAFT}`),
    )
    expect(callsTo('POST', /\/submit$/), 'nothing was meant to be submitted yet').toHaveLength(0)
  })

  it('lists the unsent drafts and resumes one into the wizard on the same draft id', async () => {
    serveTheWholeFlow()
    serveReview({ me: ME_HR, draft: UNSENT_ROW })
    serve('GET', /^\/api\/onboarding\?(.*&)?status=submitted/, { body: listOf([]) })
    serve('GET', /^\/api\/onboarding\?(.*&)?status=in_progress/, { body: listOf([UNSENT_ROW]) })
    mountAt(E7.path)

    const row = await waitFor(() => button(new RegExp(NAME_ON_THE_ID), 'the unsent draft is not listed'))
    fireEvent.click(row)

    const resume = await waitFor(() => button(/^متابعة التعبئة/, 'the unsent draft offers no way to resume it'))
    await waitFor(() => expect(resume.disabled, 'resume stayed disabled after the documents loaded').toBe(false))
    fireEvent.click(resume)

    // Both photographs the server already holds come back as captured tiles.
    await waitFor(() =>
      expect(
        screen.queryAllByText(/تم الالتقاط/).length,
        'the resumed wizard does not show the documents already uploaded',
      ).toBe(2),
    )
    expect(
      (controlFor(/الاسم/, 'input') as HTMLInputElement | null)?.value,
      'the resumed wizard lost the name on the draft',
    ).toBe(NAME_ON_THE_ID)

    next()
    await waitFor(() =>
      expect(
        callsTo('POST', new RegExp(`^/api/onboarding/${DRAFT}/ocr$`)).length,
        'the resumed wizard did not continue on the same draft',
      ).toBeGreaterThan(0),
    )
    expect(callsTo('POST', /^\/api\/onboarding$/), 'resuming created a second draft').toHaveLength(0)
    expect(callsTo('POST', /\/documents$/), 'resuming re-uploaded a document').toHaveLength(0)
    expect(lastLocation, 'the resumed draft is not in the URL').toContain(`draft=${DRAFT}`)
  })

  it('a reload onto an unsent draft offers the engineer the resume action', async () => {
    serveReview({ me: ME_ENGINEER, draft: UNSENT_ROW })
    mountAt(`${E7.path}?draft=${DRAFT}`)

    await waitFor(() =>
      expect(screen.queryAllByRole('button', { name: /^متابعة التعبئة/ }).length, 'no resume action after a reload').toBe(1),
    )
    expect(screen.queryAllByRole('button', { name: /^اعتماد|^رفض/ }), 'an unsent draft offers approval').toHaveLength(0)
  })
})
