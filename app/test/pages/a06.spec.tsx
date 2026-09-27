import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import A06Lookups from '../../src/pages/admin/A06Lookups'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'

/**
 * A-6 «القوائم المرجعية» against the real API (spec §4 and §5).
 *
 * The screen is the lookup tables the rest of the system chooses from — one
 * `SideTabs` entry per lookup, `useLookup(kind)` behind each (spec §5's A-6 bullet).
 * What it exists to prove is one sentence from `packages/contracts/src/lookups.ts`:
 * *everything a screen offers as a dropdown lives in a table with its own editor*.
 * Requirements §7-7 gives the reason in the concrete — a bank name typed twice, two
 * different ways, is a payment file that bounces on a spelling — and the same argument
 * covers nationalities, contract types, allowance types, settlement categories and
 * non-labour kinds.
 *
 * Three rules carry most of the weight below.
 *
 *   **INV-10 — archive replaces delete.** Nothing is hard-deleted; `archive()` sets
 *   `archived_at` and KEEPS the row, so every historical reference still resolves. What
 *   it blocks is a NEW reference. A screen with a delete button on a lookup row is
 *   offering to break last quarter's payment file.
 *
 *   **PD-43 — an archived row leaves the DEFAULT list and stays reachable.** The default
 *   list is the set of values a form may still OFFER, and an archived row is by
 *   definition one it may not; `include_archived` brings it back, with its `archived_at`
 *   and its usage count intact. A screen that keeps offering a bank nobody may be paid
 *   through is the screen that created the problem archiving exists to solve.
 *
 *   **PD-47 — `allowance_type.kind` gained `deduction`** (migration 0109). The
 *   customer's own catalogue is «البدلات والاستقطاعات»: five allowances (`AL-…`) and
 *   five DEDUCTIONS (`DD-…`) — social security, the advance instalment, absence, an
 *   administrative deduction, health insurance. 0102's closed set had no home for half
 *   of it and the seed filed them as `allowance`. A-6 is where this catalogue is shown
 *   to the customer and phase 5 prices from the column, so a deduction rendered as a
 *   بدل is a line added where it must be subtracted.
 *
 * The screen is approved UI (PD-6): it is wired in place, never rewritten. Today it
 * reads the module-level `INITIAL = buildDomains()` in `A06Lookups.tsx` — `NATIONALITIES`,
 * `BANKS`, `ALLOWANCE_TYPES`, `SETTLEMENTS`, `NON_LABOR` out of `src/data` — so every
 * assertion below about API data fails. That is the point.
 *
 * Written red ahead of P1-T13; made green by P1-T13 (`app/src/api/lookups.ts` +
 * `A06Lookups.tsx`).
 *
 * ── Four choices worth stating once ─────────────────────────────────────────────
 *
 *   `fetch` is stubbed with `vi.stubGlobal`, not msw. tasks.md suggests msw; msw is not
 *   installed, and `app/test/api-client.spec.ts`, `auth-boundary.spec.tsx` and the five
 *   p0 page specs already share a working fetch-stub pattern. One convention beats two.
 *
 *   Nothing here imports `app/src/api/lookups.ts`. That module does not exist yet — the
 *   wiring lane creates it — and a spec that cannot compile is not a red test, it is a
 *   broken build. The page component is imported and `fetch` is stubbed underneath it.
 *
 *   Every stubbed payload is the shape the server really sends, read off the landed
 *   code rather than invented: the row of each kind is `toRow()` in
 *   `api/src/kernel/lookups/lookup-catalogue.service.ts` (id, the kind's own
 *   `createColumns`, `archived_at` as an ISO instant, `usage_count`), the envelope is
 *   CONVENTIONS §4's `{rows, total_row_count, totals}`, the query parameter is
 *   `include_archived` (`boolParam(query, 'include_archived')`, the casing every landed
 *   org controller uses), and the 422 is `zodBody`'s verbatim — `ValidationFailed`,
 *   «فشل التحقق من صحة الطلب», `details.fields[]`. The lookups controller itself is the
 *   one piece not yet landed (`LookupsModule` still has an empty `controllers` array),
 *   so §4's path table is what these routes follow.
 *
 *   The archive is NOT a sensitive action here and this file does not pretend it is.
 *   §5.8 lists merge, department close, role and visibility changes, external
 *   offboarding and contract amendment; a lookup archive is not among them, and
 *   `archiveLookupSchema` is `{ reason: reasonText.nullable().default(null) }` — optional,
 *   recorded when given. So the reason is asserted to REACH the server when typed and
 *   the archive is asserted NOT to be refused when it is left blank. A screen that
 *   demands a reason the API does not require has invented a rule; PD-44 governs the
 *   screens where §5 says it does.
 *
 * ── Vocabulary this file fixes, because the wiring lane needs names to build to ──
 *
 * The rail keeps the approved labels: «الجنسيات» · «أنواع العقود» · «البنوك» ·
 * «أنواع البدلات والاستقطاعات» · «فئات التسويات» · «أنواع البنود غير العمالية».
 * «إضافة عنصر» opens the create dialog and «حفظ» submits it (both already in the
 * prototype); «تعديل» is the row's edit action. New surface, named here: «أرشفة» is the
 * row's archive action, «تأكيد» confirms it, «السبب» is the optional reason on that
 * step, «إظهار المؤرشفة» is the control that widens the list, and «مؤرشف» is the badge
 * an archived row carries — never «موقوف», which is the prototype's word for a row
 * somebody switched off and is exactly the distinction INV-10 removes.
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const A6 = screenDef('A-6')

// ── the kinds, as URL segments ──────────────────────────────────────────────
//
// `LOOKUP_KINDS` in `packages/contracts/src/lookups.ts`, copied rather than imported
// for the same reason the row types below are: this file is the specification the
// wiring lane works to, and it must fail when the screen asks for a kind the API does
// not serve — including one the contracts package might grow later.

const LOOKUP_KINDS = [
  'nationalities',
  'contract-types',
  'banks',
  'exchange-houses',
  'allowance-types',
  'settlement-categories',
  'non-labor-kinds',
  'ss-reasons',
  'advance-reasons',
] as const
type LookupKind = (typeof LOOKUP_KINDS)[number]

// ── the fixture ─────────────────────────────────────────────────────────────
//
// Ids are 26 lowercase hex characters because that is what the seed produces
// (`api/db/seed/ids.ts`: a sha256 slice, deliberately not a ULID, so a bookmark
// survives `pnpm db:reset && pnpm db:seed`). Nothing below depends on the shape; it is
// copied so a URL in a failure message looks like one from the running system.
//
// Every list deliberately differs from `packages/seed-data` in BOTH directions: it
// carries rows the prototype has never heard of («بنك الأردن», «اقتطاع نقابة») and
// drops rows the prototype has always shown («البنك الإسلامي الأردني»). A screen still
// reading `buildDomains()` cannot satisfy both halves at once.

/** What every read row carries beyond its own columns (`lookupRowMetaSchema`). */
type RowMeta = {
  id: string
  code: string
  name_ar: string
  /** An ISO-8601 instant, `null` while the row is live. INV-10: archived, never deleted. */
  archived_at: string | null
  /** Live rows pointing at this one, computed server-side over the reference registry. */
  usage_count: number
}

type NamedRow = RowMeta & { name_en: string | null }
type BankRow = NamedRow & { swift: string | null }
type AllowanceTypeRow = RowMeta & {
  /** PD-47 / migration 0109 — `deduction` is the fourth member, and half the catalogue. */
  kind: 'allowance' | 'reimbursement' | 'bonus' | 'deduction'
  taxable: boolean
  prorated: boolean
}
type SettlementCategoryRow = RowMeta & { sign: 1 | -1 }
type AnyLookupRow = RowMeta | NamedRow | BankRow | AllowanceTypeRow | SettlementCategoryRow

/**
 * `nationality` — `(id, code, name_ar, name_en, archived_at)` plus the count. The seed
 * inserts no English name at all, so `name_en` is `null` on every seeded row: a screen
 * that prints what it is given without checking renders the word "null" in a cell.
 *
 * «سوداني» is archived. It is not in `NATIONALITIES` either, so it can only appear on
 * screen by having been fetched.
 */
const NATIONALITIES: NamedRow[] = [
  { id: 'b7d1f0a3c94e26805fa1c3d0e2', code: 'JOR', name_ar: 'أردني', name_en: null, archived_at: null, usage_count: 512 },
  { id: 'c4a0e91d76b3820f5ad1c60e93', code: 'EGY', name_ar: 'مصري', name_en: null, archived_at: null, usage_count: 128 },
  { id: 'd90b3e6a1c47f2805be0a1d3c6', code: 'BGD', name_ar: 'بنغلاديشي', name_en: null, archived_at: null, usage_count: 41 },
  { id: 'e21c8f0a94d7b3605ce1a2f0d8', code: 'YEM', name_ar: 'يمني', name_en: null, archived_at: null, usage_count: 0 },
  {
    id: 'f83a0d1c76e492b05df1c0a3e7',
    code: 'SDN',
    name_ar: 'سوداني',
    name_en: null,
    archived_at: '2026-02-11T08:15:00.000Z',
    usage_count: 0,
  },
]

/**
 * `contract_type` — «دائم · موسمي · مؤقت · تدريب», the four spec §6 names and no fifth.
 *
 * These are NOT the four attendance types. `employment_contract.attendance_type` is HOW
 * the man is paid, a mandatory column on the contract checked against
 * «شهري · شفتات · يوميات · مقطوع» — never a lookup row and never a tag (PD-10, third
 * meeting §5.4, and 0102's own `COMMENT ON TABLE contract_type`). The prototype's
 * «أنواع العقود» tab lists the attendance types, which is the confusion this table was
 * created to end.
 */
const CONTRACT_TYPES: NamedRow[] = [
  { id: '5f60718293a4b5c6d7e8f90a1b', code: 'PERM', name_ar: 'دائم', name_en: null, archived_at: null, usage_count: 604 },
  { id: '60718293a4b5c6d7e8f90a1b2c', code: 'SEASONAL', name_ar: 'موسمي', name_en: null, archived_at: null, usage_count: 456 },
  { id: '718293a4b5c6d7e8f90a1b2c3d', code: 'TEMP', name_ar: 'مؤقت', name_en: null, archived_at: null, usage_count: 73 },
  { id: '8293a4b5c6d7e8f90a1b2c3d4e', code: 'TRAINING', name_ar: 'تدريب', name_en: null, archived_at: null, usage_count: 2 },
]

/**
 * `bank` — the §7-7 table. `swift` is a validated BIC (`swiftCode`: eight or eleven
 * upper-case characters) and it is NULLABLE, because several local banks are paid by
 * IBAN alone and the corpus has rows with no BIC at all — «بنك الاتحاد» here, which the
 * prototype shows with `UBSIJOAX` off `packages/seed-data`. The two cannot both be on
 * screen.
 *
 * «كابيتال بنك» is the archive subject further down: twelve live disbursement profiles
 * point at it, and that number is the whole reason the count is on the row.
 */
const BANKS: BankRow[] = [
  {
    id: '0a1b2c3d4e5f60718293a4b5c6',
    code: 'ARBK',
    name_ar: 'البنك العربي',
    name_en: 'Arab Bank',
    swift: 'ARABJOAX',
    archived_at: null,
    usage_count: 214,
  },
  {
    id: '1b2c3d4e5f60718293a4b5c6d7',
    code: 'HBTF',
    name_ar: 'بنك الإسكان',
    name_en: null,
    swift: 'HBHOJOAX',
    archived_at: null,
    usage_count: 96,
  },
  {
    id: '2c3d4e5f60718293a4b5c6d7e8',
    code: 'CAB',
    name_ar: 'كابيتال بنك',
    name_en: null,
    swift: 'EXCOJOAX',
    archived_at: null,
    usage_count: 12,
  },
  {
    id: '3d4e5f60718293a4b5c6d7e8f9',
    code: 'ETIH',
    name_ar: 'بنك الاتحاد',
    name_en: null,
    swift: null,
    archived_at: null,
    usage_count: 3,
  },
  {
    id: '4e5f60718293a4b5c6d7e8f90a',
    code: 'BJOR',
    name_ar: 'بنك الأردن',
    name_en: 'Bank of Jordan',
    swift: 'BJORJOAX',
    archived_at: null,
    usage_count: 0,
  },
]

const CAPITAL_BANK = BANKS[2]!
const ARAB_BANK = BANKS[0]!

/** What `POST /api/lookups/banks` hands back — the row as the server stored it. */
const CREATED_BANK: BankRow = {
  id: '8293a4b5c6d7e8f90a1b2c3d5e',
  code: 'CAIRO',
  name_ar: 'بنك القاهرة عمان',
  name_en: null,
  swift: 'CAABJOAM',
  archived_at: null,
  usage_count: 0,
}

/**
 * `exchange_house` — the seventh table (0611), and §7-7's argument applied to the channel
 * case I1 puts 346 of 456 shutdown rows on. Same shape as `nationality`: a code, two
 * names, an archive flag and the count.
 *
 * «مركز الشرق» is archived with THREE profiles still pointing at it — the state INV-10
 * exists for. The row stays, those three men keep being paid, and what is refused is the
 * NEXT reference: E-2 must stop offering it.
 */
const EXCHANGE_HOUSES: NamedRow[] = [
  { id: 'aa1b2c3d4e5f60718293a4b5c6', code: 'EXH-ALW', name_ar: 'العلاونة للصرافة', name_en: null, archived_at: null, usage_count: 346 },
  { id: 'bb2c3d4e5f60718293a4b5c6d7', code: 'EXH-KHL', name_ar: 'الخالدي للصرافة', name_en: 'Khalidi Exchange', archived_at: null, usage_count: 0 },
  {
    id: 'cc3d4e5f60718293a4b5c6d7e8',
    code: 'EXH-SHQ',
    name_ar: 'مركز الشرق للصرافة',
    name_en: null,
    archived_at: '2026-03-04T09:00:00.000Z',
    usage_count: 3,
  },
]

/**
 * `allowance_type` — PD-47's catalogue, both halves of it.
 *
 * There is NO amount column. Phase 5 prices allowances through the
 * `allowance_proration` rule kind (DD-14, shipped default tagged unconfirmed), so a
 * site that pays transport differently is a rule, not a second allowance type — and the
 * prototype's «القيمة الافتراضية» column, fed by `ALLOWANCE_TYPES[].default`, has no
 * source once the screen is wired.
 *
 * `usage_count` is zero on all six and that is a fact about the schedule, not a bug:
 * `allowance_type` has no referencing table in this phase at all (the reference
 * registry in `lookup-catalogue.service.ts` covers nationality, contract type and bank
 * only). The prototype invents counts here with `seedCount(a.code, 260)`.
 */
const ALLOWANCE_TYPES: AllowanceTypeRow[] = [
  {
    id: '93a4b5c6d7e8f90a1b2c3d4e5f',
    code: 'AL-01',
    name_ar: 'بدل مواصلات',
    kind: 'allowance',
    taxable: false,
    prorated: true,
    archived_at: null,
    usage_count: 0,
  },
  {
    id: 'a4b5c6d7e8f90a1b2c3d4e5f60',
    code: 'AL-05',
    name_ar: 'مكافأة إنتاجية',
    kind: 'bonus',
    taxable: true,
    prorated: false,
    archived_at: null,
    usage_count: 0,
  },
  {
    id: 'b5c6d7e8f90a1b2c3d4e5f6071',
    code: 'DD-01',
    name_ar: 'ضمان اجتماعي — حصة العامل',
    kind: 'deduction',
    taxable: false,
    prorated: false,
    archived_at: null,
    usage_count: 0,
  },
  {
    id: 'c6d7e8f90a1b2c3d4e5f607182',
    code: 'DD-04',
    name_ar: 'خصم إداري',
    kind: 'deduction',
    taxable: false,
    prorated: false,
    archived_at: null,
    usage_count: 0,
  },
  {
    // Not in `ALLOWANCE_TYPES` (the corpus stops at DD-05), so this row can only reach
    // the screen through the API.
    id: 'd7e8f90a1b2c3d4e5f60718293',
    code: 'DD-06',
    name_ar: 'اقتطاع نقابة',
    kind: 'deduction',
    taxable: false,
    prorated: false,
    archived_at: null,
    usage_count: 0,
  },
  {
    id: 'e8f90a1b2c3d4e5f607182930a',
    code: 'RM-01',
    name_ar: 'استرداد مصاريف سفر',
    kind: 'reimbursement',
    taxable: false,
    prorated: false,
    archived_at: null,
    usage_count: 0,
  },
]

const UNION_DEDUCTION = ALLOWANCE_TYPES[4]!

/**
 * `settlement_category` — `sign` is `+1` (adds) or `-1` (deducts), a signed SMALLINT and
 * not a boolean, because the sheets read «فئات المخالصة» as signed lines and a boolean
 * named `is_deduction` inverts itself in somebody's head every time it is read (0102's
 * own comment). No money lives here either: the prototype's «إجمالي القيمة المطلقة»
 * column is `Σ|SETTLEMENTS.amount|` over fake rows, and phase 5's
 * `settlement_component` carries its own signed amount.
 */
const SETTLEMENT_CATEGORIES: SettlementCategoryRow[] = [
  { id: 'f90a1b2c3d4e5f6071829304a5', code: 'HOURS_DIFF', name_ar: 'فرق ساعات', sign: 1, archived_at: null, usage_count: 0 },
  { id: '0a1b2c3d4e5f6071829304051f', code: 'ADMIN_DEDUCTION', name_ar: 'خصم إداري', sign: -1, archived_at: null, usage_count: 0 },
  { id: '1b2c3d4e5f60718293040516f2', code: 'BONUS', name_ar: 'مكافأة', sign: 1, archived_at: null, usage_count: 0 },
  { id: '2c3d4e5f6071829304051627f3', code: 'PRIOR_MONTH', name_ar: 'تصحيح شهر سابق', sign: 1, archived_at: null, usage_count: 0 },
]

/** `non_labor_kind` — phase 7's `non_labor_item.kind`; the catalogue is A-6's. */
const NON_LABOR_KINDS: RowMeta[] = [
  { id: '3d4e5f607182930405162738f4', code: 'MATERIAL', name_ar: 'مواد', archived_at: null, usage_count: 0 },
  { id: '4e5f60718293040516273849f5', code: 'TOOLS', name_ar: 'عدد وأدوات', archived_at: null, usage_count: 0 },
  { id: '5f6071829304051627384950f6', code: 'EQUIPMENT', name_ar: 'آليات', archived_at: null, usage_count: 0 },
  { id: '60718293040516273849506107', code: 'SCAFFOLDING', name_ar: 'سقالات', archived_at: null, usage_count: 0 },
  { id: '7182930405162738495061720a', code: 'REFRACTORY', name_ar: 'حراريات', archived_at: null, usage_count: 0 },
]

/** PD-571: `reason_code` rows in the `ss` / `advance` domains, served as ordinary lookup rows. */
const SS_REASONS: RowMeta[] = [
  { id: '8293040516273849506172830b', code: 'SS-TEST-1', name_ar: 'سبب ضمان للاختبار', archived_at: null, usage_count: 2 },
]
const ADVANCE_REASONS: RowMeta[] = [
  { id: '930405162738495061728394c0', code: 'ADV-TEST-1', name_ar: 'سبب سلفة للاختبار', archived_at: null, usage_count: 0 },
]

const CATALOGUE: Record<LookupKind, AnyLookupRow[]> = {
  nationalities: NATIONALITIES,
  'contract-types': CONTRACT_TYPES,
  banks: BANKS,
  'exchange-houses': EXCHANGE_HOUSES,
  'allowance-types': ALLOWANCE_TYPES,
  'settlement-categories': SETTLEMENT_CATEGORIES,
  'non-labor-kinds': NON_LABOR_KINDS,
  'ss-reasons': SS_REASONS,
  'advance-reasons': ADVANCE_REASONS,
}

/** The list envelope every list endpoint returns (CONVENTIONS §4, `ListResponse`). */
const listOf = (rows: readonly AnyLookupRow[], totalRowCount = rows.length) => ({
  rows,
  total_row_count: totalRowCount,
  totals: {},
})

/**
 * `zodBody`'s 422, verbatim (`api/src/platform/http/validation.pipe.ts`). A BIC is
 * eight characters or eleven with a branch suffix; «ARAB JO» is neither.
 */
const SWIFT_REJECTED = {
  code: 'ValidationFailed',
  message_ar: 'فشل التحقق من صحة الطلب',
  message_en: 'request body failed validation: swift: a BIC: 8 or 11 upper-case letters and digits',
  details: {
    fields: [
      {
        path: 'swift',
        code: 'invalid_format',
        message_ar: 'فشل التحقق من صحة الحقل',
        message_en: 'a BIC: 8 or 11 upper-case letters and digits',
      },
    ],
  },
  trace_id: '01TRACE00000000000000A0601',
}

/** A 403 from the permission guard — `PermissionDenied`, never a 401 (errors.ts). */
const LOOKUPS_DENIED = {
  code: 'PermissionDenied',
  message_ar: 'لا تملك صلاحية الاطّلاع على القوائم المرجعية',
  message_en: 'the principal may not read lookups',
  details: { permission: 'lookups.lookup.read' },
  trace_id: '01TRACE00000000000000A0602',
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
      // (`app/test/api-client.spec.ts`). Six tabs reading six queries must not make the
      // second one look broken.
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
          message_en: `a06.spec.tsx has no route for ${method} ${url}`,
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

/** `?include_archived=true` — `boolParam(query, 'include_archived')`, org's casing. */
const wantsArchived = (url: string) => /[?&]include_archived=true/.test(url)

/**
 * The seeded catalogue on every segment.
 *
 * The reply reads the URL off `match.input` so ONE route answers both the default list
 * and the widened one — which is the behaviour under test in the PD-43 case: the same
 * endpoint, one parameter apart, must give two different sets.
 */
function serveCatalogue() {
  for (const kind of LOOKUP_KINDS) {
    serve('GET', new RegExp(`^/api/lookups/${kind}(\\?|$)`), (match) => {
      const rows = CATALOGUE[kind]
      return {
        body: listOf(wantsArchived(match.input) ? rows : rows.filter((row) => row.archived_at === null)),
      }
    })
  }
}

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[A6.path]}>
        <A06Lookups screen={A6} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

// ── helpers ─────────────────────────────────────────────────────────────────

function headerOf(init: RequestInit, name: string): string | undefined {
  return new Headers(init.headers as HeadersInit | undefined).get(name) ?? undefined
}

function callsTo(method: string, pattern: RegExp) {
  return calls.filter((call) => call.method === method && pattern.test(call.url))
}

function bodyOf(init: RequestInit): Record<string, unknown> {
  return JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>
}

/** Every request this screen made to the lookup family, whatever the segment. */
function lookupCalls(method = 'GET') {
  return calls.filter((call) => call.method === method && call.url.startsWith('/api/lookups/'))
}

/** The dark in-page rail. `SideTabs` renders it as the page's only `<aside>`. */
function rail(): HTMLElement {
  const aside = document.querySelector('aside')
  if (!aside) {
    throw new Error('A-6 has no SideTabs rail — spec §5 asks for one entry per lookup domain')
  }
  return aside as HTMLElement
}

function railEntries(): HTMLElement[] {
  return within(rail()).getAllByRole('button')
}

function openTab(label: RegExp) {
  const [tab] = within(rail()).queryAllByRole('button', { name: label })
  if (!tab) throw new Error(`the rail has no entry matching ${label} — spec §5's «one entry per lookup»`)
  fireEvent.click(tab)
}

async function awaitList(kind: LookupKind) {
  await waitFor(() =>
    expect(
      callsTo('GET', new RegExp(`^/api/lookups/${kind}(\\?|$)`)).length,
      `A-6 never asked for GET /api/lookups/${kind} — the tab is still reading the ` +
        'module-level buildDomains() fixture rather than the catalogue the API holds',
    ).toBeGreaterThan(0),
  )
}

/** Switch to a domain and wait for its list to have been requested. */
async function showTab(label: RegExp, kind: LookupKind) {
  openTab(label)
  await awaitList(kind)
}

/**
 * The table row carrying `text`. Rows are located by a value the API sent — a code, an
 * Arabic name — because that is the only thing that distinguishes a row the screen
 * fetched from a row it invented.
 */
function rowFor(text: string): HTMLElement {
  // `queryAllByRole`, not `getAllByRole`: when the table is not on screen at all — the
  // list failed, or an error state replaced it — the failure has to read as "A-6 shows
  // no row for «البنك العربي»", not as a testing-library complaint about the ARIA role.
  const row = screen
    .queryAllByRole('row')
    .find((candidate) => (candidate.textContent ?? '').includes(text))
  if (!row) throw new Error(`A-6 shows no row for «${text}» — the list is not reading the API`)
  return row
}

async function awaitRow(text: string): Promise<HTMLElement> {
  return await waitFor(() => rowFor(text))
}

/**
 * The form control belonging to a labelled field.
 *
 * `Field` renders its `<label>` as a SIBLING of the control rather than around it, so
 * `getByLabelText` cannot find these today. The accessible name is tried first anyway,
 * so a wiring lane that binds label to control properly (React Hook Form makes this
 * easy) keeps passing.
 */
function controlFor(label: RegExp): HTMLElement | undefined {
  const [associated] = screen.queryAllByLabelText(label)
  if (associated) return associated as HTMLElement
  for (const node of screen.queryAllByText(label).reverse()) {
    const control = node.closest('div')?.querySelector('input, textarea, select')
    if (control) return control as HTMLElement
  }
  return undefined
}

function typeInto(label: RegExp, value: string) {
  const control = controlFor(label)
  if (!control) throw new Error(`the dialog offers no «${label}» field`)
  fireEvent.change(control, { target: { value } })
}

/** The last matching button on the page — the one inside the dialog that just opened. */
function clickLast(name: RegExp, what: string) {
  const buttons = screen.queryAllByRole('button', { name })
  const target = buttons[buttons.length - 1]
  if (!target) throw new Error(`${what}: no control matching ${name} is on screen`)
  fireEvent.click(target)
}

/** Open the archive step for one row. «أرشفة», never «حذف» and never «إيقاف» (INV-10). */
function archiveRow(row: HTMLElement) {
  const [action] = within(row).queryAllByRole('button', { name: /أرشفة|أرشف/ })
  if (!action) {
    throw new Error(
      'the row offers no «أرشفة» action — INV-10 makes archive the only way a lookup ' +
        'value leaves a dropdown, and the prototype\'s «إيقاف» toggle is local state',
    )
  }
  fireEvent.click(action)
}

/** Walk the confirmation step. `reason` undefined = leave it blank on purpose. */
function confirmArchive(reason?: string) {
  if (reason !== undefined) typeInto(/السبب/, reason)
  clickLast(/تأكيد/, 'the archive confirmation')
}

/** The control that widens the list to archived rows (PD-43). */
function showArchived() {
  const [label] = screen.queryAllByText(/إظهار المؤرشفة|المؤرشفة/)
  if (!label) {
    throw new Error(
      'A-6 offers no way to see archived values — PD-43 keeps them reachable, and an ' +
        'archive nobody can look at afterwards is a delete with extra steps',
    )
  }
  const box = label.closest('label') ?? label
  const input = box.querySelector('input')
  fireEvent.click(input ?? label)
}

const pageText = () => (document.body.textContent ?? '').replace(/\s+/g, ' ')

// ── the rail ────────────────────────────────────────────────────────────────

describe('the lookup rail', () => {
  it('asks the API for a lookup list as soon as the screen opens', async () => {
    serveCatalogue()
    mount()

    // A-6 opens on `dept` today — «الأقسام», which is not a lookup at all: departments
    // are `department` rows, dated and per site, listed by `GET /sites/{id}/departments`
    // (spec §1.4 and §4). Whatever the rail's first entry ends up being, opening the
    // screen must put real catalogue rows in front of the operator; a screen that shows
    // a table before it has asked anybody anything is showing the seed data.
    await waitFor(() =>
      expect(
        lookupCalls().length,
        'A-6 fetched nothing on open — it is still rendering buildDomains()',
      ).toBeGreaterThan(0),
    )
  })

  it('gives every lookup the API serves its own rail entry, reading its own segment', async () => {
    serveCatalogue()
    mount()

    // spec §5: *one `SideTabs` entry per lookup → `useLookup(kind)`*. One table, one
    // segment, one controller — `/lookups/{kind}` is indexed by the URL segment
    // (`LOOKUP_KINDS`), which is what let «شركات الصرافة» (0611) be a row in a const
    // instead of a seventh screen. The tab labels are the approved ones; what is
    // asserted is that each one reaches its OWN endpoint, because a rail where two tabs
    // read the same list is a rail where one of them is lying about what it is showing.
    await showTab(/الجنسيات/, 'nationalities')
    await showTab(/أنواع العقود/, 'contract-types')
    await showTab(/البنوك/, 'banks')
    await showTab(/شركات الصرافة/, 'exchange-houses')
    await showTab(/أنواع البدلات/, 'allowance-types')
    await showTab(/فئات التسويات/, 'settlement-categories')
    await showTab(/البنود غير العمالية/, 'non-labor-kinds')
    await showTab(/أسباب الضمان الاجتماعي/, 'ss-reasons')
    await showTab(/أسباب السلف/, 'advance-reasons')

    for (const kind of LOOKUP_KINDS) {
      expect(
        callsTo('GET', new RegExp(`^/api/lookups/${kind}(\\?|$)`)).length,
        `no request ever went to /api/lookups/${kind}`,
      ).toBeGreaterThan(0)
    }
  })

  it('never asks for a lookup kind the API does not serve', async () => {
    serveCatalogue()
    mount()
    await waitFor(() => expect(lookupCalls().length).toBeGreaterThan(0))

    // Two of the prototype's eight tabs are not lookups and never will be. Departments
    // are dated rows under a site (spec §1.4); reason codes are phase 0's own
    // `GET /api/reason-codes`, paged, with its own permission. Pointing either of them
    // at `/api/lookups/departments` gets a 404 from a controller that indexes its
    // handlers by `LOOKUP_KINDS` — and a 404 rendered as an empty table is a screen
    // telling an administrator the catalogue is empty when it is merely absent.
    for (const entry of railEntries()) fireEvent.click(entry)
    await waitFor(() => expect(lookupCalls().length).toBeGreaterThan(0))

    const strays = lookupCalls().filter(
      (call) =>
        !LOOKUP_KINDS.some((kind) => new RegExp(`^/api/lookups/${kind}(\\?|/|$)`).test(call.url)),
    )
    expect(
      strays.map((call) => call.url),
      'A-6 invented a lookup kind: /api/lookups/{kind} serves exactly six segments',
    ).toEqual([])
  })
})

// ── the list itself ─────────────────────────────────────────────────────────

describe('the list', () => {
  it('renders the rows the server sent, with the usage count the server computed', async () => {
    serveCatalogue()
    mount()
    await showTab(/الجنسيات/, 'nationalities')

    // «عدد مرات الاستخدام» is `usage_count` — live rows pointing at this one, counted
    // server-side over the reference registry so the number on the row and the rule that
    // refuses the next reference can never disagree about what a use is. The prototype
    // counts `EMPLOYEES.filter(...)` over 240 fake people; 512 is the population the
    // server actually looked at.
    const jordanian = await awaitRow('أردني')
    expect(within(jordanian).getByText('JOR')).toBeTruthy()
    const [count] = within(jordanian).getAllByText('512')
    expect(count, 'the usage count on the row is not the server\'s').toBeTruthy()
    // DS-11 / DS-51: every number in the Arabic page is monospace and LTR-isolated, and
    // `.num` is what carries that.
    expect(count?.closest('.num'), 'the count is not rendering through <Num>').toBeTruthy()

    // `name_en` is null on every seeded row. A cell that prints what it was handed
    // renders the word "null" beside «مصري».
    expect(pageText(), 'a null English name is being printed as text').not.toMatch(/\bnull\b/)
  })

  it('keeps no trace of the prototype\'s own catalogue', async () => {
    serveCatalogue()
    mount()
    await showTab(/الجنسيات/, 'nationalities')
    await awaitRow('أردني')

    // `NAT-1` is the id `buildDomains()` mints for the first nationality, and «عمالة
    // وافدة» is a classification the API has no column for. CONVENTIONS §6 is explicit
    // that a wired screen DELETES its fake-data fallback rather than commenting it out,
    // and this is why: a lookup screen that falls back on a stale list offers values
    // nobody may reference any more, which is precisely the failure archiving exists to
    // prevent.
    expect(screen.queryAllByText('NAT-1'), 'the prototype ids are still on screen').toHaveLength(0)
    expect(screen.queryAllByText(/عمالة وافدة|عمالة محلية/)).toHaveLength(0)

    await showTab(/البنوك/, 'banks')
    await awaitRow('البنك العربي')
    // The fixture drops «البنك الإسلامي الأردني» and «البنك الأهلي الأردني», which
    // `packages/seed-data` has always carried, and gives «بنك الاتحاد» no SWIFT where
    // the prototype hard-codes `UBSIJOAX`. A screen reading `BANKS` shows all three.
    expect(screen.queryAllByText('البنك الإسلامي الأردني')).toHaveLength(0)
    expect(screen.queryAllByText('JONBJOAX')).toHaveLength(0)
    expect(
      screen.queryAllByText('UBSIJOAX'),
      'the SWIFT beside «بنك الاتحاد» came from src/data, not from the API',
    ).toHaveLength(0)
    expect(within(await awaitRow('بنك الأردن')).getByText('BJORJOAX')).toBeTruthy()
  })

  it('states the row count the server sent, not the number of rows on the page', async () => {
    // INV-9, and the one fixture in this file whose `total_row_count` deliberately
    // disagrees with `rows.length`. The landed lookups list is unpaged, so today the
    // controller sets the two equal — which means a footer wired to `rows.length` and a
    // footer wired to the envelope look identical, and only a fixture that pulls them
    // apart can say which one was built. The query already takes `q`; the day a filter
    // or a page lands, the wrong one is silently wrong, and «الإجمالي عن 4» under a
    // catalogue of twelve is how 42,368 JOD went missing behind a SUBTOTAL over a
    // filtered range (case L2).
    serveCatalogue()
    serve('GET', /^\/api\/lookups\/nationalities(\?|$)/, {
      body: listOf(
        NATIONALITIES.filter((row) => row.archived_at === null),
        12,
      ),
    })
    mount()
    await showTab(/الجنسيات/, 'nationalities')
    await awaitRow('أردني')

    // Both count phrasings in the design system — `RowCount`'s «محسوب عن N …» and
    // `DataTable`'s footer «الإجمالي عن N …» — are primitives this task may not edit, so
    // one of them has to be fed the server's number rather than the array's length.
    expect(
      pageText(),
      'the list declares a count that is not the server\'s total_row_count',
    ).toMatch(/(محسوب عن|الإجمالي عن) 12/)
  })

  it('reads zero for a value nothing points at, rather than leaving the cell blank', async () => {
    serveCatalogue()
    mount()
    await showTab(/الجنسيات/, 'nationalities')

    // «يمني» has `usage_count: 0`. Zero is the most consequential number on this screen:
    // it is the answer to "may I archive this?", and a blank cell — or an em-dash — is
    // the same pixel as "we did not check". `allowance_type`, `settlement_category` and
    // `non_labor_kind` have no referencing table in this phase at all, so their whole
    // column is honest zeros; a screen that hides them shows six domains of nothing.
    const yemeni = await awaitRow('يمني')
    const [zero] = within(yemeni).getAllByText('0')
    expect(zero, 'a zero usage count is not rendered — the archive decision has no number').toBeTruthy()
    expect(zero?.closest('.num')).toBeTruthy()
  })
})

// ── «أنواع العقود» are contract types, not attendance types (PD-10) ──────────

describe('«أنواع العقود»', () => {
  it('lists the four contract types the API serves, and never the four attendance types', async () => {
    serveCatalogue()
    mount()
    await showTab(/أنواع العقود/, 'contract-types')

    // `contract_type` is «دائم · موسمي · مؤقت · تدريب». `employment_contract.
    // attendance_type` is «شهري · شفتات · يوميات · مقطوع» — HOW the man is paid, a
    // mandatory column on the contract, checked against a closed set, never a lookup row
    // and never a tag (PD-10, third meeting §5.4, 0102's own COMMENT ON TABLE). The
    // prototype's tab lists the attendance types with their calculation templates, which
    // is the exact confusion this table was created to end: offer «شفتات» as a contract
    // type and somebody will create a second one, and then two columns claim to answer
    // the same question with different vocabularies.
    await awaitRow('دائم')
    expect(within(rowFor('موسمي')).getByText('SEASONAL')).toBeTruthy()
    expect(within(rowFor('تدريب')).getByText('TRAINING')).toBeTruthy()

    for (const attendanceType of ['شهري', 'شفتات', 'يوميات', 'مقطوع']) {
      expect(
        screen.queryAllByText(new RegExp(attendanceType)),
        `«${attendanceType}» is being offered as a contract type — it is an attendance type (PD-10)`,
      ).toHaveLength(0)
    }
    // And the calculation templates the prototype pairs them with belong to the rule
    // catalogue (§4.3), not to this table.
    expect(pageText()).not.toMatch(/daily_wage|lump_sum/)
  })
})

// ── banks: a lookup, never free text (§7-7) ─────────────────────────────────

describe('البنوك', () => {
  it('renders each SWIFT exactly as the API sent it, and nothing where there is none', async () => {
    serveCatalogue()
    mount()
    await showTab(/البنوك/, 'banks')

    // The SWIFT code is what the payment file carries and a transposed character in it is
    // money that leaves and does not arrive — which is why `swiftCode` validates the BIC
    // server-side and why it renders through `<Code>`: monospace, LTR-isolated, so a
    // human comparing it against a bank letter can compare it character by character
    // inside a right-to-left page.
    const arab = await awaitRow('البنك العربي')
    const [swift] = within(arab).getAllByText('ARABJOAX')
    expect(swift, 'the SWIFT is not on the row').toBeTruthy()
    expect(swift?.closest('.num'), 'the SWIFT is not rendering monospace/LTR (DS-11, DS-51)').toBeTruthy()

    // `swift` is nullable: several local banks are paid by IBAN alone and the corpus has
    // rows with no BIC at all. The cell must be empty. Printing "null", or falling back
    // to the bank's own code, invents a BIC that a payment file would then carry — so
    // the code may appear ONCE on the row, in the column that is the code.
    const union = rowFor('بنك الاتحاد')
    expect(union.textContent ?? '', 'a bank with no BIC is showing something in its place').not.toMatch(
      /null|undefined/,
    )
    expect(
      within(union).queryAllByText('ETIH').length,
      'the bank\'s own code has been repeated into the SWIFT column',
    ).toBe(1)

    // §7-7 in the operator's own words: this is a closed reference list, and no screen
    // anywhere accepts a bank as free text.
    expect(screen.getAllByText(/لا يُسمح بإدخال اسم بنك كنص حر|قائمة مرجعية مغلقة/).length).toBeGreaterThan(0)
  })

  it('creates a bank with the contracts payload and an Idempotency-Key', async () => {
    let created = false
    serveCatalogue()
    serve('GET', /^\/api\/lookups\/banks(\?|$)/, (match) => {
      const rows = created ? [...BANKS, CREATED_BANK] : BANKS
      return {
        body: listOf(wantsArchived(match.input) ? rows : rows.filter((row) => row.archived_at === null)),
      }
    })
    serve('POST', /^\/api\/lookups\/banks$/, () => {
      created = true
      return { body: CREATED_BANK }
    })

    mount()
    await showTab(/البنوك/, 'banks')
    await awaitRow('البنك العربي')

    fireEvent.click(screen.getByRole('button', { name: /إضافة عنصر/ }))
    typeInto(/^الرمز/, 'CAIRO')
    typeInto(/البنك|الاسم/, 'بنك القاهرة عمان')
    typeInto(/السويفت|SWIFT/, 'CAABJOAM')
    clickLast(/حفظ/, 'the create dialog')

    const [post] = await waitFor(() => {
      const posts = callsTo('POST', /^\/api\/lookups\/banks$/)
      if (posts.length === 0) throw new Error('the create dialog sent nothing')
      return posts
    })

    // The payload is `createBankSchema`, which is also what the API validates with
    // (CONVENTIONS §6: RHF bound to the contracts schema). The prototype's `FormState`
    // is `{name, code, meta, amount}` — `meta` is a display blob and `amount` has no
    // column on any of the six tables, so a form that posts its own state posts three
    // fields the server will reject and omits `name_ar`, which it needs.
    const body = bodyOf(post?.init ?? {})
    expect(body['code']).toBe('CAIRO')
    expect(body['name_ar'], 'the Arabic name did not reach the payload as name_ar').toBe('بنك القاهرة عمان')
    expect(body['swift']).toBe('CAABJOAM')
    for (const stray of ['meta', 'amount', 'name', 'active', 'usage']) {
      expect(stray in body, `the prototype's «${stray}» is still in the request body`).toBe(false)
    }
    // A double-click on a slow connection must not produce two banks to reconcile.
    expect(headerOf(post?.init ?? {}, 'Idempotency-Key')).toBeTruthy()

    // The list is the source of truth, so the mutation invalidates it rather than
    // splicing its response into local state — otherwise the row on screen and the row
    // on the server drift the moment anybody else adds one.
    expect(within(await awaitRow('بنك القاهرة عمان')).getByText('CAABJOAM')).toBeTruthy()
  })

  it('never sends a code on an edit, because a code is not editable', async () => {
    serveCatalogue()
    serve('PUT', new RegExp(`^/api/lookups/banks/${ARAB_BANK.id}$`), {
      body: { ...ARAB_BANK, name_ar: 'البنك العربي ش.م.ع' },
    })

    mount()
    await showTab(/البنوك/, 'banks')
    const arab = await awaitRow('البنك العربي')

    fireEvent.click(within(arab).getByRole('button', { name: /تعديل/ }))
    typeInto(/البنك|الاسم/, 'البنك العربي ش.م.ع')
    clickLast(/حفظ/, 'the edit dialog')

    const [put] = await waitFor(() => {
      const puts = callsTo('PUT', /^\/api\/lookups\/banks\//)
      if (puts.length === 0) throw new Error('the edit dialog sent nothing')
      return puts
    })
    expect(put?.url).toBe(`/api/lookups/banks/${ARAB_BANK.id}`)

    // `code` is absent from all six UPDATE schemas on purpose: it is the stable handle
    // the seeds, the customer's own sheets and every export join on, and a code that
    // changes under a historical reference is worse than a name spelled wrong. A bad
    // code is fixed by archiving the row and creating its replacement — so the dialog
    // must show the code and refuse to let anybody type into it, rather than sending a
    // field the API silently ignores.
    const body = bodyOf(put?.init ?? {})
    expect('code' in body, 'the edit request carries a code — `code` is not editable').toBe(false)
    expect(body['name_ar']).toBe('البنك العربي ش.م.ع')
    for (const control of screen.queryAllByDisplayValue('ARBK')) {
      const field = control as HTMLInputElement
      expect(
        field.readOnly || field.disabled,
        'the code is offered as an editable field in the edit dialog',
      ).toBe(true)
    }
  })

  it('keeps the dialog open and shows the API\'s message when the SWIFT is refused', async () => {
    serveCatalogue()
    serve('POST', /^\/api\/lookups\/banks$/, { status: 422, body: SWIFT_REJECTED })

    mount()
    await showTab(/البنوك/, 'banks')
    await awaitRow('البنك العربي')

    fireEvent.click(screen.getByRole('button', { name: /إضافة عنصر/ }))
    typeInto(/^الرمز/, 'BADBIC')
    typeInto(/البنك|الاسم/, 'بنك تجريبي')
    typeInto(/السويفت|SWIFT/, 'ARAB JO')
    clickLast(/حفظ/, 'the create dialog')

    await waitFor(() =>
      expect(
        screen.getAllByText(new RegExp(SWIFT_REJECTED.message_ar)).length,
        'the 422 came back and the operator was not told what it said',
      ).toBeGreaterThan(0),
    )

    // Two things must survive the refusal. The typed values, because retyping a bank's
    // details after a rejected BIC is where the SECOND spelling of a bank name comes
    // from — the exact failure §7-7 exists to stop. And the catalogue behind it, because
    // an error page costs the reader the list they were working against.
    expect(
      screen.queryAllByDisplayValue('بنك تجريبي').length,
      'the dialog was thrown away with the operator\'s input in it',
    ).toBeGreaterThan(0)
    expect(rowFor('البنك العربي')).toBeTruthy()
  })
})

// ── «البدلات والاستقطاعات» (PD-47) ───────────────────────────────────────────

describe('PD-571 · أسباب الضمان الاجتماعي / أسباب السلف', () => {
  it('lists the served SS reasons with their usage count, and creates one with code + names only', async () => {
    serveCatalogue()
    serve('POST', /^\/api\/lookups\/ss-reasons$/, () => ({
      body: { id: 'a0b1c2d3e4f5061728394a5b6c', code: 'SS-NEW', name_ar: 'سبب جديد', name_en: 'New', archived_at: null, usage_count: 0 },
    }))
    mount()
    await showTab(/أسباب الضمان الاجتماعي/, 'ss-reasons')
    const row = await awaitRow('سبب ضمان للاختبار')
    expect(within(row).getByText('2')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /إضافة عنصر/ }))
    typeInto(/^الرمز/, 'SS-NEW')
    typeInto(/^السبب/, 'سبب جديد')
    typeInto(/بالإنجليزية/, 'New')
    clickLast(/حفظ/, 'the create dialog')
    const [post] = await waitFor(() => {
      const posts = callsTo('POST', /^\/api\/lookups\/ss-reasons$/)
      if (posts.length === 0) throw new Error('the create dialog sent nothing')
      return posts
    })
    expect(bodyOf(post?.init ?? {})).toEqual({ code: 'SS-NEW', name_ar: 'سبب جديد', name_en: 'New' })
  })

  it('offers archive on an advance reason, like every other list', async () => {
    serveCatalogue()
    mount()
    await showTab(/أسباب السلف/, 'advance-reasons')
    const row = await awaitRow('سبب سلفة للاختبار')
    expect(within(row).queryAllByRole('button', { name: /أرشفة/ }).length).toBeGreaterThan(0)
  })
})

describe('أنواع البدلات والاستقطاعات', () => {
  it('shows a deduction as a deduction, never as a بدل', async () => {
    serveCatalogue()
    mount()
    await showTab(/أنواع البدلات/, 'allowance-types')

    // PD-47 / migration 0109. Five of the customer's ten rows are «استقطاعات» — social
    // security, the advance instalment, absence, an administrative deduction, health
    // insurance — and until 0109 the closed CHECK had no member for them, so the seed
    // filed «استقطاع ضمان اجتماعي» as a بدل. A-6 is the screen that shows this catalogue
    // to the customer and phase 5 prices from the column: a deduction labelled بدل is a
    // line that will be ADDED where it must be SUBTRACTED. «اقتطاع نقابة» carries the
    // assertion because the corpus stops at DD-05, so nothing but the API can put it on
    // screen.
    const union = await awaitRow(UNION_DEDUCTION.name_ar)
    expect(within(union).getByText('DD-06')).toBeTruthy()
    expect(
      union.textContent ?? '',
      'a deduction row is wearing the word «بدل» — PD-47 is the whole reason `deduction` exists',
    ).not.toMatch(/بدل/)
    expect(within(union).getAllByText(/استقطاع|خصم/).length).toBeGreaterThan(0)

    // And the raw enum is never what an Arabic-speaking payroll accountant is shown.
    // Four kinds cross the wire in English; four Arabic words come back out.
    for (const kind of ['allowance', 'deduction', 'reimbursement', 'bonus']) {
      expect(
        screen.queryAllByText(new RegExp(kind)),
        `«${kind}» is being shown to the user instead of its Arabic label`,
      ).toHaveLength(0)
    }
  })

  it('shows no default amount, because no allowance type carries one', async () => {
    serveCatalogue()
    mount()
    await showTab(/أنواع البدلات/, 'allowance-types')
    await awaitRow('بدل مواصلات')

    // The catalogue is a catalogue. Phase 5 prices allowances through the
    // `allowance_proration` rule kind (DD-14, shipped default tagged unconfirmed), so a
    // site that pays transport differently is a RULE, not a second allowance type —
    // which is exactly why `createAllowanceTypeSchema` has no amount field and
    // `allowance_type` has no amount column. The prototype's «القيمة الافتراضية» column
    // is `ALLOWANCE_TYPES[].default`: 25.000 for transport, 40.000 for housing. Left on
    // screen after wiring, it is a number with no source that an administrator will
    // reasonably believe somebody is being paid.
    expect(
      screen.queryAllByText(/القيمة الافتراضية/),
      'the amount column survived the wiring — the API sends no amount for an allowance type',
    ).toHaveLength(0)
    expect(screen.queryAllByText('25.000')).toHaveLength(0)
    expect(screen.queryAllByText('40.000')).toHaveLength(0)

    // What the row DOES carry is the two flags phase 5 reads as of the run: whether the
    // amount enters the income-tax base, and whether a partial month earns a partial
    // amount. «بدل مواصلات» is untaxed and prorated; «مكافأة إنتاجية» is taxed and NOT
    // prorated — a lump sum does not earn a fraction of itself for a fraction of a
    // month. Both flags are asserted from BOTH sides, because a screen that prints
    // «خاضع للضريبة» on every row regardless is indistinguishable from one that reads
    // the column, right up until somebody makes a decision on it.
    const transport = rowFor('بدل مواصلات')
    const bonus = rowFor('مكافأة إنتاجية')
    expect(transport.textContent ?? '', 'a non-taxable allowance is not shown as one').toMatch(
      /غير خاضع للضريبة|معفى/,
    )
    expect(bonus.textContent ?? '').toMatch(/خاضع للضريبة/)
    expect(
      bonus.textContent ?? '',
      'a taxable bonus is being shown as exempt — the two rows read the same',
    ).not.toMatch(/غير خاضع للضريبة|معفى/)
    expect(transport.textContent ?? '', 'the prorated flag is not on the row').toMatch(/تناسب/)
    expect(transport.textContent ?? '').not.toMatch(/لا يتناسب|غير متناسب/)
    expect(bonus.textContent ?? '', 'a lump-sum bonus is being shown as prorated').toMatch(
      /لا يتناسب|غير متناسب/,
    )
  })
})

// ── «فئات التسويات» ─────────────────────────────────────────────────────────

describe('فئات التسويات', () => {
  it('shows which way a category moves the settlement, and no money at all', async () => {
    serveCatalogue()
    mount()
    await showTab(/فئات التسويات/, 'settlement-categories')

    // `sign` is `+1` (adds) or `-1` (deducts) — a signed SMALLINT rather than a boolean,
    // because the sheets read «فئات المخالصة» as signed lines and a boolean named
    // `is_deduction` inverts itself in somebody's head every time it is read. It is the
    // one field on any lookup here that changes the MEANING of a line rather than its
    // label, so it has to be visible on the row: «خصم إداري» subtracts, «مكافأة» adds,
    // and a screen that renders both identically has hidden the only thing that
    // distinguishes them. The wording is the wiring lane's to choose; that the reader
    // can tell the two apart is not.
    // «خصم» is skipped in the alternation on purpose: it is inside this row's own NAME,
    // so a screen rendering nothing at all would match it.
    const deduction = await awaitRow('خصم إداري')
    expect(
      deduction.textContent ?? '',
      'nothing on the row says this category SUBTRACTS from a settlement',
    ).toMatch(/-1|−1|يخصم|يُخصم|سالب/)
    expect(rowFor('مكافأة').textContent ?? '', 'and nothing says this one ADDS').toMatch(
      /\+1|يضاف|يُضاف|موجب/,
    )

    // `settlement_category` carries no amount: phase 5's `settlement_component` stores
    // its own signed amount, and the prototype's «إجمالي القيمة المطلقة» column is
    // `Σ|SETTLEMENTS.amount|` over a fake ledger. Its usage count is an honest zero —
    // there is no referencing table in this phase at all (the reference registry covers
    // nationality, contract type and bank) — where the prototype's «N تسوية» badge is
    // that same fake ledger counted again.
    expect(screen.queryAllByText(/إجمالي القيمة المطلقة/)).toHaveLength(0)
    expect(
      within(deduction).getAllByText('0').length,
      'the usage count is not the server\'s zero',
    ).toBeGreaterThan(0)
  })
})

// ── archive replaces delete (INV-10 · PD-43) ────────────────────────────────

describe('archive', () => {
  it('is the only way a value leaves the catalogue — nothing on the screen deletes', async () => {
    serveCatalogue()
    mount()
    await showTab(/البنوك/, 'banks')
    const capital = await awaitRow('كابيتال بنك')

    // INV-10: nothing is hard-deleted, anywhere, ever. `archive()` sets `archived_at` and
    // KEEPS the row, so last quarter's payment file still resolves the bank it named;
    // what the archive blocks is the NEXT reference. There is no delete payload anywhere
    // in `packages/contracts/src/lookups.ts` for the same reason, and a delete control on
    // this screen is an offer the API cannot honour.
    for (const button of screen.getAllByRole('button')) {
      const name = `${button.getAttribute('title') ?? ''} ${button.textContent ?? ''}`
      expect(name, 'A-6 offers to delete a lookup value — INV-10 says archive').not.toMatch(
        /حذف|إزالة|شطب/,
      )
    }
    // And the surviving action is named for what it does. «إيقاف» is the prototype's
    // local toggle and it says something else: a stopped row and an archived one are the
    // same row in different words, and only one of them is a thing the API can store.
    expect(
      within(capital).queryAllByRole('button', { name: /أرشفة|أرشف/ }).length,
      'the row has no archive action',
    ).toBeGreaterThan(0)
  })

  it('states how many live rows still point at the value, then posts the archive', async () => {
    let archived = false
    serveCatalogue()
    serve('GET', /^\/api\/lookups\/banks(\?|$)/, (match) => {
      const rows = archived
        ? BANKS.map((row) =>
            row.id === CAPITAL_BANK.id ? { ...row, archived_at: '2026-09-03T06:00:00.000Z' } : row,
          )
        : BANKS
      return {
        body: listOf(wantsArchived(match.input) ? rows : rows.filter((row) => row.archived_at === null)),
      }
    })
    serve('POST', new RegExp(`^/api/lookups/banks/${CAPITAL_BANK.id}/archive$`), () => {
      archived = true
      return { body: { ...CAPITAL_BANK, archived_at: '2026-09-03T06:00:00.000Z' } }
    })

    mount()
    await showTab(/البنوك/, 'banks')
    archiveRow(await awaitRow('كابيتال بنك'))

    // `usage_count` is on the LIST rather than behind a second request precisely so this
    // step can show it: archiving a bank twelve people are paid through is a decision the
    // operator can only take with the twelve in front of them
    // (`lookupRowMetaSchema`'s own note). The confirmation is where that number has to be
    // — after it, the operator has already decided.
    await waitFor(() =>
      expect(
        pageText(),
        'the archive step does not say how many live rows still point at this bank',
      ).toMatch(/12/),
    )

    confirmArchive('البنك أغلق فرعه في المفرق ولم يعد يُصرف من خلاله')

    const [post] = await waitFor(() => {
      const posts = callsTo('POST', /\/archive$/)
      if (posts.length === 0) throw new Error('the archive confirmation sent nothing')
      return posts
    })
    expect(post?.url).toBe(`/api/lookups/banks/${CAPITAL_BANK.id}/archive`)
    expect(headerOf(post?.init ?? {}, 'Idempotency-Key')).toBeTruthy()

    // And the row leaves the DEFAULT list, because the default list is the set of values
    // a form may still offer (`LookupListQuery`'s own settlement of the question). It
    // leaves by the list being refetched, not by being spliced out locally: a bank
    // archived in another session must disappear here too.
    await waitFor(() =>
      expect(
        screen.queryAllByText('كابيتال بنك'),
        'the archived bank is still being offered',
      ).toHaveLength(0),
    )
    expect(rowFor('البنك العربي')).toBeTruthy()
  })

  it('records the reason when one is given, and does not demand one when it is not', async () => {
    serveCatalogue()
    serve('POST', new RegExp(`^/api/lookups/banks/${CAPITAL_BANK.id}/archive$`), {
      body: { ...CAPITAL_BANK, archived_at: '2026-09-03T06:00:00.000Z' },
    })

    mount()
    await showTab(/البنوك/, 'banks')
    archiveRow(await awaitRow('كابيتال بنك'))
    confirmArchive('لم يعد يُصرف من خلاله')

    const [withReason] = await waitFor(() => {
      const posts = callsTo('POST', /\/archive$/)
      if (posts.length === 0) throw new Error('the archive confirmation sent nothing')
      return posts
    })
    // "Who retired «موسمي» and why" is the question asked six months later, not six
    // minutes later, and it can only be answered by what the browser actually sent.
    expect(bodyOf(withReason?.init ?? {})['reason']).toBe('لم يعد يُصرف من خلاله')

    // Now the same action with the reason left blank. §5.8 does not list a lookup
    // archive among the sensitive operations and `archiveLookupSchema` is
    // `{reason: reasonText.nullable().default(null)}` — optional, recorded when given. A
    // screen that refuses without one has invented a rule the API does not have, and
    // invented rules are how a mandatory reason becomes «تعديل» typed nine hundred times.
    cleanup()
    calls = []
    mount()
    await showTab(/البنوك/, 'banks')
    archiveRow(await awaitRow('كابيتال بنك'))
    confirmArchive()

    const [withoutReason] = await waitFor(() => {
      const posts = callsTo('POST', /\/archive$/)
      if (posts.length === 0) {
        throw new Error('the archive was refused for want of a reason the API does not require')
      }
      return posts
    })
    const body = bodyOf(withoutReason?.init ?? {})
    expect(
      body['reason'] ?? null,
      'a blank reason must cross the wire as null, never as an empty string the audit trail keeps',
    ).toBe(null)
  })

  it('brings an archived value back with include_archived, badged as archived', async () => {
    serveCatalogue()
    mount()
    await showTab(/الجنسيات/, 'nationalities')
    await awaitRow('أردني')

    // PD-43, first half. «سوداني» is archived, so it is not in the set a form may offer
    // and it is not in the list — and the screen must not have asked for it either: an
    // A-6 that always sends `include_archived=true` shows the operator a catalogue that
    // is bigger than the one every other screen's dropdown will show them.
    expect(screen.queryAllByText('سوداني'), 'an archived value is in the default list').toHaveLength(0)
    expect(
      callsTo('GET', /^\/api\/lookups\/nationalities/).every((call) => !wantsArchived(call.url)),
      'the default list asked for archived rows',
    ).toBe(true)

    showArchived()

    // Second half: the row is never gone (INV-10). It comes back through the same
    // endpoint one parameter apart, carrying its `archived_at` and its usage count, so
    // "which nationality did we retire, and when?" has an answer inside the screen that
    // retired it.
    await waitFor(() =>
      expect(
        callsTo('GET', /^\/api\/lookups\/nationalities/).some((call) => wantsArchived(call.url)),
        'nothing re-requested the list with include_archived=true',
      ).toBe(true),
    )
    const sudanese = await awaitRow('سوداني')
    expect(
      within(sudanese).getAllByText(/مؤرشف/).length,
      'the archived row is not marked as archived — it reads as an offerable value',
    ).toBeGreaterThan(0)
    expect(rowFor('أردني')).toBeTruthy()
  })

  it('offers unarchive on an archived row, and POSTs …/unarchive with the reason (INV-10 cuts both ways)', async () => {
    const SUDANESE = NATIONALITIES.find((row) => row.code === 'SDN')!
    let restored = false
    serveCatalogue()
    serve('GET', /^\/api\/lookups\/nationalities(\?|$)/, (match) => {
      const rows = restored
        ? NATIONALITIES.map((row) => (row.id === SUDANESE.id ? { ...row, archived_at: null } : row))
        : NATIONALITIES
      return {
        body: listOf(wantsArchived(match.input) ? rows : rows.filter((row) => row.archived_at === null)),
      }
    })
    serve('POST', new RegExp(`^/api/lookups/nationalities/${SUDANESE.id}/unarchive$`), () => {
      restored = true
      return { body: { ...SUDANESE, archived_at: null } }
    })

    mount()
    await showTab(/الجنسيات/, 'nationalities')
    await awaitRow('أردني')
    showArchived()
    const sudanese = await awaitRow('سوداني')

    // An archived row must not offer archive again — and it MUST offer the way back. A
    // kept row nobody can restore is a delete with a badge on it.
    expect(within(sudanese).queryAllByRole('button', { name: /^أرشفة/ })).toHaveLength(0)
    const [restore] = within(sudanese).queryAllByRole('button', { name: /إلغاء أرشفة|إلغاء الأرشفة/ })
    if (!restore) throw new Error('the archived row offers no «إلغاء الأرشفة» action')
    fireEvent.click(restore)

    typeInto(/السبب/, 'عاد التعاقد مع عمالة سودانية')
    clickLast(/تأكيد إلغاء الأرشفة/, 'the unarchive confirmation')

    const [post] = await waitFor(() => {
      const posts = callsTo('POST', /\/unarchive$/)
      if (posts.length === 0) throw new Error('the unarchive confirmation sent nothing')
      return posts
    })
    expect(post?.url).toBe(`/api/lookups/nationalities/${SUDANESE.id}/unarchive`)
    expect(bodyOf(post?.init ?? {})['reason']).toBe('عاد التعاقد مع عمالة سودانية')
    expect(headerOf(post?.init ?? {}, 'Idempotency-Key')).toBeTruthy()
    expect(callsTo('POST', /\/archive$/), 'the restore must not be an archive in disguise').toHaveLength(0)

    // Back as an offerable value, from a re-read of the server: the badge is gone.
    await waitFor(() => expect(within(rowFor('سوداني')).queryAllByText(/مؤرشف/)).toHaveLength(0))
  })
})

// ── when the API refuses ────────────────────────────────────────────────────

describe('when the list cannot be read', () => {
  it('says so, instead of showing an empty catalogue', async () => {
    serve('GET', /^\/api\/lookups\//, { status: 403, body: LOOKUPS_DENIED })
    mount()

    await waitFor(() => expect(lookupCalls().length).toBeGreaterThan(0))

    // A 403 is «not you», not «nothing here» (errors.ts: `PermissionDenied` is 403 and
    // never 401, so an honest client is not sent into a login loop it cannot win). The
    // difference matters more on this screen than on most: an administrator who reads
    // «لا توجد عناصر» on the bank list concludes the catalogue was never seeded and adds
    // «البنك العربي» a second time — which is the duplicate §7-7 made banks a lookup to
    // prevent.
    await waitFor(() =>
      expect(
        screen.getAllByText(new RegExp(LOOKUPS_DENIED.message_ar)).length,
        'the refusal was swallowed — the screen is showing an empty catalogue instead',
      ).toBeGreaterThan(0),
    )
    expect(pageText(), 'an unreadable list is being reported as an empty one').not.toMatch(
      /(محسوب عن|الإجمالي عن) 0/,
    )
    // The rail survives, so the reader can go somewhere they are allowed to be.
    expect(railEntries().length).toBeGreaterThan(0)
  })
})
