import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  ClientRow,
  CommercialContractRow,
  DeclarationImportPreview,
  DeclarationRow,
  DepartmentRow,
  PatternRow,
  SiteRow,
} from '@tajwal/contracts'
import R09ClientDeclaration from '../../src/pages/roster/R09ClientDeclaration'
import { TESTIDS } from '../../src/testids'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'

/**
 * R-9 «إعلان روستر العميل» against the real API (phase-2 spec §2.7 and §4, BR-24, FR-ROS-8).
 *
 * The screen is one idea, and it is not the idea the prototype implements.
 *
 * The client keeps his own roster in his own vocabulary — a D/N/OFF calendar and duty
 * strings he writes as `"12*2"` (twelve hours, two shifts) and `"6*1"`. Tajwal keeps an
 * employment roster: patterns, segments, المطلوب. R-9 is the TRANSLATION LAYER between
 * them, and translation here is a POLICY, never an inference (س62): a declared code is
 * mapped onto an internal pattern by a human, through `PUT …/mapping`, and the importer
 * never guesses one (`declaration.service.ts`, and `it('mapping is a policy…')` below).
 *
 * The second idea is CONVENTIONS §4's preview-before-bulk law. `POST …/import` ALWAYS
 * parses and answers with the diff and the unmapped codes; only a second call carrying
 * `?confirm=true` writes. «A bulk endpoint that only says "ok" is a defect in this
 * repository» — because the codes it could not map are the entire reason a human is
 * looking at this screen.
 *
 * The third is the one that decides whether this screen helps or harms. Maint's client
 * declares 24 of 39 workers on 12×2 while payroll computes all 39 as monthly 8 h + 1.25
 * OT, and BOTH ARE CORRECT: one is a coverage commitment the client bought, the other the
 * employment agreement the men are paid under. This is a MAPPING WITH AN INTENTIONAL GAP,
 * not a reconciliation. The gap is the margin and phase 7 prices it — so a screen that
 * renders it as a match rate to be driven to 100 % is a screen that will get somebody to
 * close it, and whoever closes it destroys the only figure in the system that says what
 * the deal is worth while believing he is fixing a data-quality problem.
 *
 * This file automates the first half of gate.md §3 check 11 — *"R-9 / R-10: import the
 * Maint-style sample; UNMAPPED CODES ARE LISTED BEFORE CONFIRM"* — plus §5's R-9 row
 * (*import (file → parsed rows + unmapped codes) → mapping editor (code → pattern) →
 * confirm*) and README §6's «import; mapping editor code → pattern; unmapped codes».
 * R-10's half (24 declared vs 39 employed, priced column disabled) is R-10's file.
 *
 * The screen is approved UI (PD-6): it is wired in place, never rewritten. Today it reads
 * `SITES`, `PATTERNS`, `CYCLES` and `employeesByDept` from `src/data`, and everything it
 * shows about the client's plan is invented at render time — a module-level `CLIENT_TOKENS`
 * array («12*2 D», «12*7», «8*5», «ON-CALL»), a `QUARANTINED` list of three refs, a file
 * name, an importer's name and a timestamp, and a fourteen-day D/N/OFF grid produced by
 * `clientSlot()`, which offsets a hard-coded sequence by `Number(jobNo) % length` and then
 * flips roughly nine per cent of the cells at random through `seeded()`. Every assertion
 * below fails against that, and that is the point.
 *
 * Written red for the wiring lane; made green by `app/src/api/rostering.ts` +
 * `R09ClientDeclaration.tsx`.
 *
 * Six choices worth stating once:
 *
 *   `fetch` is stubbed with `vi.stubGlobal`, not msw. msw is not installed; the p0/p1 page
 *   specs, `api-client.spec.ts` and `auth-boundary.spec.tsx` already share this pattern, and
 *   one convention beats two. Each reply is built INSIDE the mock so every call gets a fresh
 *   `Response` — a body stream can be consumed once, and two components reading the same
 *   query must not make the second one look broken.
 *
 *   No `app/src/api/rostering.ts` is imported. That module does not exist yet — the wiring
 *   lane creates it — and importing it would break the typecheck that is part of the gate.
 *   A spec that cannot compile is not a red test, it is a broken build. So the PAGE is
 *   imported and `fetch` is stubbed underneath it.
 *
 *   Every payload is the shape the server really sends, read off the landed code and never
 *   retyped: `DeclarationRow`, `DeclarationImportPreview` and `PatternRow` come from
 *   `@tajwal/contracts`; `GET /client-roster-declarations` and `GET /patterns` answer in the
 *   `{rows, total_row_count, totals}` envelope their controllers build (INV-9, CONVENTIONS
 *   §4) — three phase-2 specs read a list body flat and it cost a day (PD-94) — while
 *   `POST …/import` answers with the preview OBJECT, unenveloped, because it is one report
 *   and not a list (`declaration.controller.ts` returns `DeclarationImportPreview`). The
 *   422 is `validation.pipe.ts`'s envelope verbatim and the 403 is `permission.guard.ts`'s.
 *
 *   No case asks for a REASON on any of R-9's writes, and that is deliberate.
 *   `importDeclarationSchema` and `putDeclarationMappingSchema` have no `reason` field, and
 *   neither `rostering.declaration.import` nor `rostering.declaration.set_mapping` is in
 *   `SENSITIVE_PERMISSIONS` (`api/test/authz/matrix.ts` — only `rostering.flip.confirm` is,
 *   in this module). Asserting a reason prompt here would send the wiring lane to build a
 *   field the Zod schema strips and the audit row never stores. What IS asserted is the
 *   `Idempotency-Key` CONVENTIONS §4 requires on every non-`GET`.
 *
 *   The period is a LITERAL, not a date computed from the clock, and that is the opposite
 *   choice from `a01.spec.tsx` for the opposite reason. Nothing in these three endpoints
 *   compares anything to `today()`; `period` is an accounting period, a fact about the
 *   corpus in the way an invoice number is. `2026-05` is case B6's month — Maint's declared
 *   May against the 39 contracts that hold a May segment — and a fixture that drifted with
 *   the wall calendar would stop being that month.
 *
 *   The import stub answers with the Maint file's preview WHATEVER the request body carries,
 *   and the body is asserted only for the `(contract, department, period)` triple that says
 *   which set is being written into. The server owns the parse; what R-9 owes is the round
 *   trip and the rendering of the answer. See the notes on multipart under `startImport()`.
 *
 * New surface this file names (the prototype has no preview, no confirm, no period control
 * and no unmapped-code list, so these accessible names are part of the specification):
 * «معاينة الاستيراد» is the card the preview lands in; «رموز غير مربوطة» — a label the
 * prototype already uses on a KPI — heads the list of codes inside it, one entry per code
 * carrying the code, the duty string the client wrote and the heads it stands for;
 * «تأكيد الاستيراد» is the control that sends `?confirm=true` and exists only after a
 * preview; «الفترة» is the period control that puts `period=` on every read. The import
 * control is «إدخال إعلان العميل» (Q-30) — the prototype's «إعادة استيراد» only re-posted the
 * stored rows against themselves and was removed. The mapping editor keeps the
 * `<select>` per row the approved layout has, including its «— غير مربوط —» option.
 *
 * Four more sentences the preview has to be able to say, named here for the same reason —
 * the wiring lane is free to phrase each as any one of the alternatives the case lists:
 * that nothing has been written yet («لم يُكتب» / «قبل التأكيد» / «معاينة فقط»); what each
 * previewed row would DO («دون تغيير» / «معدَّل» / «جديد», one per `change` verdict); the
 * total the server summed; and, when the period holds no declaration, an empty state —
 * `DataTable`'s own «لا توجد بيانات» satisfies it. The count keeps the approved `RowCount`
 * («محسوب عن N رمز»); what changes is that N is the SERVER's `total_row_count` and not the
 * length of an array the browser is holding.
 *
 * One structural requirement follows from how these cases read the screen, and it is a
 * requirement rather than an accident: a value the operator has to READ as a value — a
 * code, a duty string, a headcount — gets an element of its own (a cell, a `Num`, a
 * `Code`). Adjacent cells join without a separator in `textContent`, so `<td>6*1</td>`
 * beside `<td>11</td>` reads as «6*111»; a number nobody can point at is also a number
 * nobody can find.
 *
 * Where the triple comes from. §5's R-9 row and README §6 give this screen three
 * declaration endpoints and no way to name its own scope, while `importDeclarationSchema`
 * makes `(commercial_contract_id, department_id, period)` mandatory and
 * `GET /client-roster-declarations` filters on all three. So the phase-1 reads the wiring
 * already has hooks for (`useSites`, `useDepartments`, `useClients`,
 * `useCommercialContracts` in `src/api/org.ts`) are stubbed below with ONE row each,
 * carrying exactly the ids the cases assert on — present so a screen that has to ask which
 * department it is looking at is not answered with a 501 that would read as a bug in the
 * screen. Nothing asserts on them; which control the operator picks his scope with is not
 * this file's to decide.
 *
 * Anti-tautology, stated once:
 *
 *   The NEGATIVE control is `it('renders the rows the server sent…')`: it names the codes,
 *   the duty strings and the heads that must be on screen, so a component that rendered
 *   nothing at all — or threw — fails it rather than passing by absence.
 *
 *   The POSITIVE control is the first half of `it('presents the declaration as a coverage
 *   commitment…')`: «التزام تغطية» / «ليست تسوية» / «مقصودة» are already in the prototype's
 *   own callout, hard-coded in JSX, so that assertion passes TODAY and proves nothing on its
 *   own. It is there to be paired with the second half of the same case and with
 *   `it('renders no day-by-day agreement…')`, which cannot pass against a synthesised grid,
 *   a synthesised match rate or a synthesised worker list. Words about an intentional gap
 *   over numbers nobody sent are worse than silence: they make the invention credible.
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const R9 = screenDef('R-9')

// ── the fixture: Maint's May, as the server holds it ────────────────────────

/** Case B6's month, and the seed's («Declarations: Maint-style … for one Cementra department»). */
const PERIOD = '2026-05'
/** A period the same department also has a declaration in — the period filter's other side. */
const PRIOR_PERIOD = '2026-04'

const CONTRACT_ID = '01JCONTRACT00000MAINT0001'
const DEPT_ID = '01JDEPT000000000MAINT0001'
const SITE_ID = '01JSITE0000000CEMENTRA001'
const CLIENT_ID = '01JCLIENT00000CEMENTRA001'

const MHD1_ID = '01JPATTERN00000000MHD0001'
const MHD4_ID = '01JPATTERN00000000MHD0004'
const M_ID = '01JPATTERN000000MAINT0M01'

/**
 * The internal patterns the mapping editor chooses from — `GET /patterns?department=&period=`.
 *
 * `period` is MANDATORY on that query (BR-14, `listPatternsQuerySchema`, `422
 * PatternScopeRequired`) and this fixture is why the API bothers: `M` is 168 h at Cementra
 * and Maint and 200 h at GAS in the same May 2026 (case B1). A mapping editor that asked
 * for patterns without a period would not offer the wrong pattern — it would offer A
 * pattern, and nothing downstream could tell which one the operator picked.
 */
const pattern = (over: Partial<PatternRow> & Pick<PatternRow, 'id' | 'code' | 'name_ar'>): PatternRow => ({
  legal_entity_id: 'TAJWAL',
  scope_site_id: SITE_ID,
  scope_department_id: DEPT_ID,
  name_en: null,
  period_kind: 'monthly_slice',
  period_start: '2026-05-01',
  period_end: '2026-05-31',
  generated_from_cycle_id: null,
  generator_version: null,
  crew_offset: null,
  sliced_from_pattern_id: null,
  authored: true,
  person_id: null,
  dedup_of_pattern_id: null,
  period_seconds: 0,
  work_days: 0,
  rest_days: 0,
  boundary_split_days: 0,
  retired_at: null,
  created_by: 'seed',
  created_at: '2026-04-01T05:00:00.000Z',
  ...over,
})

/**
 * Their names carry no «12×2» and no ASCII digit, and both of those are deliberate.
 *
 * A mapping editor renders every option of every row, so a pattern NAMED «الصيانة — 12×2»
 * would put the string «12×2» on screen from the server's own answer — and the case below
 * that forbids «12×2» is about the DUTY STRING being rewritten, which it could then never
 * distinguish from a pattern that is simply called that. The same for digits: «٨» keeps
 * `M`'s eight hours out of the way of the headcounts the rows are read for.
 *
 * `period_seconds` is B1's own arithmetic: `M` is 168 h at Cementra and Maint
 * (`requirements.md` line 481) = 604,800 s over 21 work days; a 12-hour post over May's 31
 * days is 1,339,200 s. Neither is asserted — they are here so the fixture is a pattern the
 * API could really have sent rather than a shape with plausible fields.
 */
const MHD1 = pattern({ id: MHD1_ID, code: 'MHD1', name_ar: 'الصيانة — منصب نهاري', period_seconds: 1_339_200, work_days: 31 })
const MHD4 = pattern({ id: MHD4_ID, code: 'MHD4', name_ar: 'الصيانة — منصب ليلي', period_seconds: 1_339_200, work_days: 31 })
const MAINT_M = pattern({ id: M_ID, code: 'M', name_ar: 'الصيانة — شهري ٨ ساعات', period_seconds: 604_800, work_days: 21, rest_days: 10 })

const PATTERN_ROWS = [MHD1, MHD4, MAINT_M]

/** In `packages/seed-data`'s `PATTERNS` and in nothing the server sends — the fallback detector. */
const PROTOTYPE_ONLY_PATTERNS = ['PT-JPMC-A1', 'PT-JPMC-A2', 'PT-JPMC-A3', 'PT-JPMC-B1']

/**
 * The scope, as phase 1 holds it — one client, one site, one department, one commercial
 * contract, and no second of anything.
 *
 * These exist so the `(contract, department, period)` triple the three declaration
 * endpoints demand is DISCOVERABLE by the screen instead of being a constant the test knows
 * and the wiring cannot. One row each, because a picker with one option lands on the id the
 * cases assert on however the wiring chooses to render it. No ASCII digit appears in any
 * name or code: the cases below read headcounts off the page by their exact text, and a
 * «قسم ٢٤» would be indistinguishable from a declaration of 24 heads.
 *
 * Shapes are `org.ts`'s own (`SiteRow`, `DepartmentRow`, `ClientRow`,
 * `CommercialContractRow`), and the routes they are served on are the ones
 * `app/src/api/org.ts` really calls: `/sites`, `/sites/{id}/departments`, `/clients`,
 * `/clients/{id}/commercial-contracts`.
 */
const CLIENT: ClientRow = {
  id: CLIENT_ID,
  legal_entity_id: 'TAJWAL',
  code: 'CEMENTRA',
  name_ar: 'مصنع الإسمنت',
  name_en: null,
  tags: [],
  status: 'active',
  archived_at: null,
  created_by: 'seed',
  created_at: '2026-01-04T07:00:00.000Z',
}

const SITE: SiteRow = {
  id: SITE_ID,
  legal_entity_id: 'TAJWAL',
  client_id: CLIENT_ID,
  code: 'CEMENTRA',
  name_ar: 'موقع الإسمنت',
  name_en: null,
  geo_label: null,
  geo_lat: null,
  geo_lng: null,
  timezone: 'Asia/Amman',
  profile_id: null,
  tone: 'slate',
  archived_at: null,
  created_by: 'seed',
  created_at: '2026-01-04T07:00:00.000Z',
}

const DEPARTMENT: DepartmentRow = {
  id: DEPT_ID,
  legal_entity_id: 'TAJWAL',
  site_id: SITE_ID,
  series_id: 'SERIES-MAINT',
  name_ar: 'قسم الصيانة',
  name_en: null,
  opened_on: '2026-01-01',
  closed_on: null,
  outside_base_contract: false,
  price_list_override_id: null,
  cost_centre: null,
  /**
   * Zero on purpose, and it is the ONE field here worth a sentence. `headcount` is A-2's
   * live-contract count — the EMPLOYED side, the 39 of BR-24 — and R-9 must not put it
   * beside the client's 24 (that is R-10's screen and R-10's permission). A fixture that
   * handed this screen the employed number would make the subtraction available to anybody
   * who wired a KPI, and no case here would catch it.
   */
  headcount: 0,
  created_by: 'seed',
  created_at: '2026-01-04T07:00:00.000Z',
}

const COMMERCIAL_CONTRACT: CommercialContractRow = {
  id: CONTRACT_ID,
  legal_entity_id: 'TAJWAL',
  client_id: CLIENT_ID,
  series_id: 'SERIES-CEMENTRA-MAINT',
  contract_number: 'CEMENTRA-MAINT',
  valid_from: '2026-01-01',
  valid_to: null,
  price_list_id: null,
  invoice_template_id: null,
  holiday_recognition_policy_id: null,
  special_month_billing_face: 'value',
  billable_default: true,
  external_reverify_days: 90,
  supersedes_commercial_contract_id: null,
  quotation_id: null,
  correction_policy: null,
  status: 'active',
  created_by: 'seed',
  created_at: '2026-01-04T07:00:00.000Z',
}

const DECL_D_ID = '01JDECL000000000MAINT05D1'
const DECL_N_ID = '01JDECL000000000MAINT05N1'
const DECL_OFF_ID = '01JDECL000000000MAINT05O1'
const DECL_APRIL_ID = '01JDECL000000000MAINT04D1'

const BATCH_REF = 'MAINT-MP-2026-05'

const declaration = (
  over: Partial<DeclarationRow> & Pick<DeclarationRow, 'id' | 'declared_shift_code' | 'declared_headcount'>,
): DeclarationRow => ({
  legal_entity_id: 'TAJWAL',
  commercial_contract_id: CONTRACT_ID,
  department_id: DEPT_ID,
  period: PERIOD,
  duty_string: null,
  mapped_pattern_id: null,
  mapped_pattern_code: null,
  import_batch_ref: BATCH_REF,
  imported_at: '2026-04-28T07:15:00.000Z',
  imported_by: '01JUSER0000000000000CLERK',
  ...over,
})

/**
 * What stands in the table before anybody touches this screen: two codes for May, one of
 * them already translated by a human on an earlier pass.
 *
 * `"12*2"` is the corpus's own duty string and 24 is the corpus's own headcount
 * (`requirements.md` line 486, gate.md §2's `b6` row). `"6*1"` at 8 heads is an authored
 * input, chosen — the way `b6-client-roster-translation.spec.ts` chooses its own — so that
 * no sum in this file lands on 24 or on 39: a total that coincided with a golden number
 * would let a wrong reading pass.
 */
const DECL_D: DeclarationRow = declaration({
  id: DECL_D_ID,
  declared_shift_code: 'D',
  duty_string: '12*2',
  declared_headcount: 24,
  mapped_pattern_id: MHD1_ID,
  mapped_pattern_code: 'MHD1',
})

const DECL_N: DeclarationRow = declaration({
  id: DECL_N_ID,
  declared_shift_code: 'N',
  duty_string: '6*1',
  declared_headcount: 8,
})

/**
 * April's declaration for the same contract and department. It exists so `period` is
 * LOAD-BEARING rather than decorative: a screen that reads the list without one gets three
 * rows and two different answers for «D», and the counts below say so.
 */
const DECL_APRIL: DeclarationRow = declaration({
  id: DECL_APRIL_ID,
  period: PRIOR_PERIOD,
  declared_shift_code: 'D',
  duty_string: '12*2',
  declared_headcount: 20,
  mapped_pattern_id: MHD1_ID,
  mapped_pattern_code: 'MHD1',
  import_batch_ref: 'MAINT-MP-2026-04',
})

const SEEDED_DECLARATIONS = [DECL_D, DECL_N, DECL_APRIL]

/**
 * The preview `POST /client-roster-declarations/import` answers with — the Maint file
 * re-uploaded after a mapping was fixed, which is the flow `declaration.service.ts`'s own
 * header describes.
 *
 * All three of the importer's verdicts are in it, because a diff that can only say one of
 * them is not a diff: `D` stands at 24 and does not move (`unchanged`), `N` was declared at
 * 8 and the client now says 11 (`changed`), and `OFF` is new to this period (`added`).
 *
 * `mapped_pattern_id` is null on both `N` and `OFF` and stays null through the confirm —
 * THE IMPORT NEVER SETS ONE (spec §2.7, س62). `D` carries MHD1 only because a human put it
 * there, and re-importing does not move a mapping already made.
 */
const IMPORT_N_HEADS = 11
const IMPORT_OFF_HEADS = 7
const DECLARED_TOTAL = 24 + IMPORT_N_HEADS + IMPORT_OFF_HEADS // 42 — not 24, not 39, not 8

const previewRows: DeclarationImportPreview['rows'] = [
  {
    declared_shift_code: 'D',
    duty_string: '12*2',
    declared_headcount: 24,
    mapped_pattern_id: MHD1_ID,
    mapped_pattern_code: 'MHD1',
    change: 'unchanged',
  },
  {
    declared_shift_code: 'N',
    duty_string: '6*1',
    declared_headcount: IMPORT_N_HEADS,
    mapped_pattern_id: null,
    mapped_pattern_code: null,
    change: 'changed',
  },
  {
    declared_shift_code: 'OFF',
    duty_string: null,
    declared_headcount: IMPORT_OFF_HEADS,
    mapped_pattern_id: null,
    mapped_pattern_code: null,
    change: 'added',
  },
]

const previewOf = (written: boolean): DeclarationImportPreview => ({
  commercial_contract_id: CONTRACT_ID,
  department_id: DEPT_ID,
  period: PERIOD,
  // Unmapped FIRST, in the type and on the wire, deliberately (contracts/declaration.ts).
  unmapped_codes: previewRows
    .filter((row) => row.mapped_pattern_id === null)
    .map((row) => ({
      declared_shift_code: row.declared_shift_code,
      duty_string: row.duty_string,
      declared_headcount: row.declared_headcount,
    })),
  rows: previewRows,
  declared_headcount_total: DECLARED_TOTAL,
  written,
})

/** Strings only `R09ClientDeclaration.tsx`'s module-level fixtures can put on screen. */
const PROTOTYPE_ONLY_TEXT = [
  '12*2 D',
  '12*2 N',
  '12*7',
  '8*5',
  'ON-CALL',
  'MAINT-041',
  'MAINT-052',
  'MAINT-058',
  'JPMC_Maintenance_ClientRoster_Aug2026.xlsx',
  'م. زياد حدادين — ممثل العميل',
]

/** The list envelope every list endpoint returns (CONVENTIONS §4, `ListResponse`, INV-9). */
const listOf = <T,>(rows: readonly T[], totalRows: readonly T[] = rows) => ({
  rows,
  // `DeclarationController.list` pages through `pageOf` (default limit 50) and takes the
  // count from a `count(*) OVER ()` window over the FILTERED set. The visible rows are only
  // one page; the screen's KPI/footer must keep reading this full-set count.
  total_row_count: totalRows.length,
  totals: {},
})

/** `permission.guard.ts`'s 403, envelope verbatim, for `rostering.declaration.read`. */
const PERMISSION_DENIED = {
  code: 'PermissionDenied',
  message_ar: 'ليست لديك صلاحية لهذا الإجراء',
  message_en: 'this action requires one of: rostering.declaration.read',
  details: { required: ['rostering.declaration.read'] },
  trace_id: '01JTRACE00000000000000R09',
}

/**
 * `zodBody(importDeclarationSchema)`'s refusal, envelope verbatim — the shape a duty string
 * the client mistyped comes back as. `dutyString`'s own regex message is quoted in
 * `details.fields[].message_en`, and the path names the row, because the fix is in the file.
 */
const IMPORT_REJECTED = {
  code: 'ValidationFailed',
  message_ar: 'فشل التحقق من صحة الطلب',
  message_en:
    'request body failed validation: rows.2.duty_string: a duty string as <hours>*<shifts>, e.g. "12*2"',
  details: {
    fields: [
      {
        path: 'rows.2.duty_string',
        code: 'invalid_format',
        message_en: 'a duty string as <hours>*<shifts>, e.g. "12*2"',
        message_ar: 'فشل التحقق من صحة الحقل',
      },
    ],
  },
  trace_id: '01JTRACE00000000000000422',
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
/** Mutable per test: confirm and mapping write into it, so a refetch sees the table as the
 *  server now holds it rather than as the test set it up. */
let stored: DeclarationRow[] = []
/** The patterns `GET /patterns` holds — a test may add site-wide or other-department ones. */
let patternRows: PatternRow[] = []

/** Later registrations win, so a test can override a default without unstubbing. */
function serve(method: string, path: RegExp, reply: Route['reply']) {
  routes.unshift({ method, path, reply })
}

beforeEach(() => {
  // The screen opens on the business clock's month (MonthPicker); pin it to 2026, the fixtures' year so
  // the fixtures stay reachable whatever year the suite runs in. Only `Date` is faked.
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-09-15T09:00:00Z'))
  routes = []
  calls = []
  stored = SEEDED_DECLARATIONS.map((row) => ({ ...row }))
  patternRows = [...PATTERN_ROWS]

  vi.stubGlobal(
    'fetch',
    vi.fn((input: unknown, init: RequestInit = {}) => {
      const url = new URL(String(input), 'http://tajwal.test')
      const recorded: Recorded = {
        method: (init.method ?? 'GET').toUpperCase(),
        path: url.pathname,
        query: url.searchParams,
        body:
          typeof init.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : undefined,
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
            message_en: `r09.spec.tsx has no route for ${recorded.method} ${recorded.path}`,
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
  vi.useRealTimers()
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const DECLARATIONS = /^\/api\/client-roster-declarations$/
const IMPORT = /^\/api\/client-roster-declarations\/import$/
const MAPPING = /^\/api\/client-roster-declarations\/([^/]+)\/mapping$/
const PATTERNS = /^\/api\/patterns$/

/** Apply the previewed file to `stored` exactly as `import(confirm = true)` does. */
function applyPreview() {
  for (const row of previewRows) {
    const index = stored.findIndex(
      (candidate) => candidate.period === PERIOD && candidate.declared_shift_code === row.declared_shift_code,
    )
    if (index === -1) {
      stored.push(
        declaration({
          id: DECL_OFF_ID,
          declared_shift_code: row.declared_shift_code,
          duty_string: row.duty_string,
          declared_headcount: row.declared_headcount,
        }),
      )
      continue
    }
    // duty string and headcount move; the MAPPING does not (spec §2.7, س62).
    stored[index] = {
      ...(stored[index] as DeclarationRow),
      duty_string: row.duty_string,
      declared_headcount: row.declared_headcount,
    }
  }
}

function serveSeededState() {
  /**
   * `contract`, `department` and `period` are FILTERS the server owns
   * (`PgDeclarationService.list`), never join keys the browser reproduces (INV-8). A
   * filter this stub does not receive is a filter the screen did not send, and the row
   * counts below are what says so.
   */
  serve('GET', DECLARATIONS, (req) => {
    const period = req.query.get('period')
    const department = req.query.get('department')
    const contract = req.query.get('contract')
    const fullRows = stored.filter(
      (row) =>
        (!period || row.period === period) &&
        (!department || row.department_id === department) &&
        (!contract || row.commercial_contract_id === contract),
    )
    const page = Number(req.query.get('page') ?? '1')
    const limit = Number(req.query.get('limit') ?? '50')
    const start = Math.max(0, (page - 1) * limit)
    return { body: listOf(fullRows.slice(start, start + limit), fullRows) }
  })

  serve('POST', IMPORT, (req) => {
    const confirm = req.query.get('confirm') === 'true'
    if (confirm) applyPreview()
    return { body: previewOf(confirm) }
  })

  serve('PUT', MAPPING, (req, match) => {
    const index = stored.findIndex((row) => row.id === match[1])
    if (index === -1) {
      return {
        status: 404,
        body: {
          code: 'NotFoundException',
          message_ar: 'المورد غير موجود',
          message_en: `client_roster_declaration ${match[1]} does not exist`,
          details: {},
          trace_id: '01JTRACE00000000000000404',
        },
      }
    }
    const mappedPatternId = (req.body?.['mapped_pattern_id'] ?? null) as string | null
    const found = PATTERN_ROWS.find((row) => row.id === mappedPatternId)
    const updated: DeclarationRow = {
      ...(stored[index] as DeclarationRow),
      mapped_pattern_id: mappedPatternId,
      mapped_pattern_code: found?.code ?? null,
    }
    stored[index] = updated
    return { body: updated }
  })

  /**
   * BR-14 in the query string, enforced the way `parseListPatternsQuery` enforces it: a
   * request with no `period` is `422 PatternScopeRequired`, not a list. A stub that
   * answered it anyway would let a period-blind mapping editor pass.
   */
  serve('GET', PATTERNS, (req) => {
    if (!req.query.get('period')) {
      return {
        status: 422,
        body: {
          code: 'PatternScopeRequired',
          message_ar: 'يجب تحديد الفترة (period) عند طلب الأنماط — رمز النمط وحده ليس مفتاحاً (BR-14)',
          message_en: 'GET /patterns requires `period`',
          details: {},
          trace_id: '01JTRACE00000000000000414',
        },
      }
    }
    // `PatternService.list`'s own filters: `site` and `department` match EXACTLY — a
    // department filter never returns a site-wide pattern (Q-28), which is why R-9 asks by site.
    const site = req.query.get('site')
    const dept = req.query.get('department')
    return {
      body: listOf(patternRows.filter((row) =>
        (!site || row.scope_site_id === site) && (!dept || row.scope_department_id === dept))),
    }
  })

  /**
   * The scope reads (phase 1), on the routes `app/src/api/org.ts` really calls. Present so a
   * wiring that has to ASK which contract and department it is looking at gets an answer
   * instead of this file's 501 — `importDeclarationSchema` makes both ids mandatory and §5's
   * R-9 row names neither. NOTHING below asserts on them: the id that reaches the API is
   * asserted, the widget that produced it is not.
   */
  serve('GET', /^\/api\/sites$/, { body: listOf([SITE]) })
  serve('GET', /^\/api\/sites\/[^/]+\/departments$/, { body: listOf([DEPARTMENT]) })
  serve('GET', /^\/api\/departments\/[^/]+$/, { body: DEPARTMENT })
  serve('GET', /^\/api\/clients$/, { body: listOf([CLIENT]) })
  serve('GET', /^\/api\/clients\/[^/]+\/commercial-contracts$/, { body: listOf([COMMERCIAL_CONTRACT]) })
  serve('GET', /^\/api\/commercial-contracts\/[^/]+$/, { body: COMMERCIAL_CONTRACT })

  // A session that may import, so «إدخال إعلان العميل» — R-9's only way into the import — is
  // on screen; the permission case below overrides it with a reader's session.
  serve('GET', ME_ROUTE, { body: meWith(CAN_IMPORT) })
}

const ME_ROUTE = /^\/api\/auth\/me$/
const meWith = (permissions: string[]) => ({
  user: { id: '01JUSER0000000000000CLERK', login: 'clerk', display_name: 'مدخل بيانات' },
  realm: 'staff',
  roles: ['site_manager'],
  permissions,
  scopes: [],
  field_visibility: {},
})
const CAN_IMPORT = ['rostering.declaration.read', 'rostering.declaration.import', 'rostering.declaration.set_mapping']

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[R9.path]}>
        <R09ClientDeclaration screen={R9} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

// ── reading the page ────────────────────────────────────────────────────────

const callsTo = (method: string, path: RegExp) =>
  calls.filter((call) => call.method === method && path.test(call.path))

/** Everything that is not a read — where the preview law needs "nothing was written". */
const writes = () => calls.filter((call) => call.method !== 'GET')

const confirmCalls = () => callsTo('POST', IMPORT).filter((call) => call.query.get('confirm') === 'true')

const idempotencyKeyOf = (call: Recorded) => call.headers.get('Idempotency-Key') ?? undefined

const pageText = () => (document.body.textContent ?? '').replace(/\s+/g, ' ')

/**
 * The `<section class="card">` whose header matches. `Card` is a DO-NOT-EDIT primitive and
 * its header is the only stable handle on a region of this page — R-9 has four or five
 * cards and most of what follows is about ONE of them.
 */
function cardTitled(title: RegExp, why: string): HTMLElement {
  const found = Array.from(document.querySelectorAll<HTMLElement>('section.card')).find((card) =>
    title.test(card.querySelector('header')?.textContent ?? ''),
  )
  if (!found) throw new Error(`R-9 has no card titled ${title} on screen — ${why}`)
  return found
}

/** The mapping editor: the approved «جدول الربط — رموز العميل ↔ الأنماط الداخلية» card. */
const mappingCard = () =>
  cardTitled(/جدول الربط/, 'the approved layout puts the declared codes and their patterns here')

/** The preview surface this file names: where `POST …/import` lands before confirm. */
const previewCard = () =>
  cardTitled(
    /معاينة الاستيراد/,
    'CONVENTIONS §4 gives the import a preview, and gate.md §3.11 reads the unmapped codes off it',
  )

/** A row inside a region, located the way a user points at one. */
function rowIn(root: HTMLElement, match: RegExp, why: string): HTMLElement {
  const row = within(root)
    .queryAllByRole('row')
    .find((candidate) => match.test(candidate.textContent ?? ''))
  if (!row) throw new Error(`no row matching ${match} — ${why}`)
  return row
}

/**
 * Does this region render `fact` — as a value of its own if `fact` is a string, anywhere in
 * its text if it is a pattern?
 *
 * The distinction is not pedantry. Adjacent cells join with no separator in `textContent`,
 * so a row reading «N» · «6*1» · «11» comes out as `N6*111`, in which neither `\bN\b` nor
 * `\b11\b` can be found — an assertion written that way fails against a CORRECT screen. So
 * every value the operator reads as a value is asserted as an element of its own, and only
 * prose (a verdict, a label) is matched as a substring.
 */
const says = (root: HTMLElement, fact: string | RegExp): boolean =>
  typeof fact === 'string'
    ? within(root).queryAllByText(fact).length > 0
    : fact.test(root.textContent ?? '')

/** Every row or list entry inside the preview whose text matches. */
function previewEntries(match: RegExp, why: string): HTMLElement[] {
  const card = previewCard()
  const found = Array.from(
    card.querySelectorAll<HTMLElement>('tr, li, [role="row"], [role="listitem"]'),
  ).filter((node) => match.test(node.textContent ?? ''))
  if (found.length === 0) {
    throw new Error(
      `the preview lists nothing matching ${match} — a count alone is not a list, and the code ` +
        `is what the operator has to decide about — ${why}`,
    )
  }
  return found
}

/**
 * The ONE entry of the preview that carries every fact in `must`.
 *
 * Deliberately not "the first row matching": `unmapped_codes` comes first in the answer and
 * the diff rows follow, by design (`contracts/declaration.ts`), so a code the client left
 * untranslated appears in the card TWICE — once among the decisions still to make and once
 * among the changes about to land. Pinning the first node matching «6*1» would then demand
 * a change verdict from the unmapped entry, or a headcount from the diff row, depending on
 * a layout choice that is the wiring lane's to make. What each case insists on is that SOME
 * entry states the facts it is about.
 */
function previewEntrySaying(
  match: RegExp,
  must: readonly (string | RegExp)[],
  why: string,
): HTMLElement {
  const entries = previewEntries(match, why)
  const found = entries.find((entry) => must.every((fact) => says(entry, fact)))
  if (!found) {
    throw new Error(
      `no entry of the preview matching ${match} states ${must.map(String).join(' and ')} — ${why}`,
    )
  }
  return found
}

function actionButton(name: RegExp, why: string): HTMLElement {
  const [button] = screen.queryAllByRole('button', { name })
  if (!button) throw new Error(`R-9 offers no ${name} control — ${why}`)
  return button
}

/**
 * Start an import, through R-9's only entry to one: «إدخال إعلان العميل».
 *
 * spec §4 annotates this endpoint «(multipart)», but nothing in `api/src` parses one: the
 * landed `DeclarationController.import` is `@Body(zodBody(importDeclarationSchema))`, and the
 * contract's own comment settles it — the rows are «posted directly by tests and by R-9's
 * editor». The editor opens on the rows stored for the scope, so pressing «معاينة» at once
 * previews them; the stub answers Maint's preview whatever is posted, and the assertions are
 * about the round trip and the rendering of the answer.
 */
async function startImport() {
  const button = await waitFor(() => {
    const found = screen.queryByRole('button', { name: /إدخال إعلان العميل/ }) as HTMLButtonElement | null
    if (!found) throw new Error('R-9 offers no import control — §5 gives it «import → mapping editor → confirm»')
    if (found.disabled) throw new Error('«إدخال إعلان العميل» is still waiting for the scope')
    return found
  })
  fireEvent.click(button)
  fireEvent.click(await waitFor(() => screen.getByRole('button', { name: /^معاينة$/ })))
}

/** Import, and wait for the preview call to have gone out. */
async function preview() {
  await startImport()
  await waitFor(() =>
    expect(
      callsTo('POST', IMPORT).length,
      'pressing import sent no POST /api/client-roster-declarations/import — the screen is still ' +
        'faking the round trip with a setTimeout',
    ).toBeGreaterThan(0),
  )
}

/** The `<select>` on one declaration's row of the mapping editor. */
function mappingSelect(match: RegExp): HTMLSelectElement {
  const row = rowIn(mappingCard(), match, 'the mapping editor is not showing the declarations the server sent')
  const select = within(row).queryAllByRole('combobox')[0]
  if (!select) throw new Error(`the row matching ${match} offers no pattern selector`)
  return select as HTMLSelectElement
}

/** The `<option>` of a select whose label matches — its VALUE is what the form submits. */
function optionValue(select: HTMLSelectElement, label: RegExp): string {
  const option = Array.from(select.options).find((candidate) => label.test(candidate.textContent ?? ''))
  if (!option) throw new Error(`the pattern selector offers no option matching ${label}`)
  return option.value
}

/** `periodString`'s own shape — the value the API takes, not a rendered Arabic month name. */
const PERIOD_SHAPE = /^\d{4}-(0[1-9]|1[0-2])$/

const controlLabel = (el: Element) =>
  `${el.closest('label')?.textContent ?? ''} ${el.parentElement?.textContent ?? ''}`

/**
 * The «الفترة» control this file names as new surface, recognised the three ways
 * `r10.spec.tsx` recognises its own — a value already shaped like a period, a native month
 * input, or a control the layout labels as the period — so the wiring lane picks the
 * widget. What is NOT negotiable is the value: `period=` on every read is a `yyyy-MM`
 * string, because that is what `periodString` accepts.
 */
function periodControl(): HTMLInputElement | HTMLSelectElement {
  const found = Array.from(
    document.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input, select'),
  ).find(
    (el) =>
      PERIOD_SHAPE.test(el.value) ||
      (el instanceof HTMLInputElement && el.type === 'month') ||
      /الفترة|الشهر/.test(controlLabel(el)),
  )
  if (!found) {
    throw new Error(
      'R-9 has no «الفترة» control — the period is still the module-level YEAR/MONTH constant, and ' +
        'a declaration belongs to one accounting period',
    )
  }
  return found
}

/** Drive the period. A `<select>` has to carry the API's own string as its option VALUE. */
function setPeriod(period: string) {
  const control = periodControl()
  if (control instanceof HTMLSelectElement) {
    const option = Array.from(control.options).find((candidate) => candidate.value === period)
    if (!option) {
      throw new Error(
        `the «الفترة» control offers no option valued ${period} — its option values must be the ` +
          'yyyy-MM strings the API takes, not the Arabic month labels beside them',
      )
    }
  }
  fireEvent.change(control, { target: { value: period } })
}

// ── the declaration list (GET /client-roster-declarations) ──────────────────

describe('the declaration list comes from GET /client-roster-declarations', () => {
  it('renders the codes the server sent for this contract, department and period', async () => {
    serveSeededState()
    mount()

    await waitFor(() =>
      expect(
        callsTo('GET', DECLARATIONS).length,
        'R-9 never asked for GET /api/client-roster-declarations — it is still reading CLIENT_TOKENS',
      ).toBeGreaterThan(0),
    )

    // THE NEGATIVE CONTROL. The declared codes, the duty strings the client wrote and the
    // heads he committed have to be on screen; a component that rendered nothing, or threw,
    // fails here rather than passing by absence.
    await waitFor(() => expect(screen.getAllByText(/12\*2/).length).toBeGreaterThan(0))
    expect(screen.getAllByText(/6\*1/).length).toBeGreaterThan(0)

    const card = mappingCard()
    expect(
      says(rowIn(card, /12\*2/, 'the 12×2 declaration is not on screen'), '24'),
      'the 12×2 row does not state the heads the client committed',
    ).toBe(true)
    expect(
      says(rowIn(card, /6\*1/, 'the 6×1 declaration is not on screen'), '8'),
      'the 6×1 row does not state the heads the client committed',
    ).toBe(true)

    // The already-translated code shows WHICH pattern a human put behind it, not merely
    // that one exists: `mapped_pattern_code` is on `DeclarationRow` precisely because the id
    // alone tells the operator nothing about what he is looking at.
    //
    // Read off the SELECT rather than the row's text: every row of a mapping editor renders
    // every option, so «MHD1» is in the text of the 6×1 row too, and an assertion on the row
    // would pass while the screen showed the operator nothing about this code at all.
    const mapped = mappingSelect(/12\*2/)
    expect(mapped.value, 'the mapping editor does not carry the pattern «12*2» stands on').toBe(MHD1_ID)
    expect(mapped.selectedOptions[0]?.textContent ?? '').toMatch(/MHD1/)

    // CONVENTIONS §6 is explicit that a wired screen DELETES its fake-data fallback rather
    // than commenting it out, and this is why: «12*7» and «ON-CALL» are codes this client
    // never declared, and a quarantine list of three refs nobody uploaded invites somebody
    // to go looking for rows that do not exist.
    for (const invented of PROTOTYPE_ONLY_TEXT) {
      expect(
        screen.queryAllByText(invented),
        `«${invented}» is on screen and the server never sent it — R-9 is still reading src/data`,
      ).toHaveLength(0)
    }
  })

  it('states the count the SERVER computed over the filtered period, and follows «الفترة»', async () => {
    serveSeededState()
    mount()
    await waitFor(() => expect(screen.getAllByText(/12\*2/).length).toBeGreaterThan(0))

    // The first unscoped read discovers the latest period; the table is authoritative only
    // after that period has gone back to the server. Do not assert the discovery page's
    // three rows as if they were the May set of two.
    await waitFor(() =>
      expect(
        callsTo('GET', DECLARATIONS).some((call) => call.query.get('period') === PERIOD),
        'R-9 did not re-read the declaration list with the discovered period',
      ).toBe(true),
    )
    await waitFor(() => expect(pageText()).toMatch(/(محسوب عن|الإجمالي عن) 2 /))

    // May has two declared codes. The prototype's own footer says six, because six is the
    // length of a module-level array — and that is the gap INV-9 is about: a count that
    // describes what the browser is holding rather than what the server counted over the
    // filter it was given.
    expect(
      pageText(),
      'the mapping editor does not state how many codes the server counted for this period',
    ).toMatch(/(محسوب عن|الإجمالي عن) 2 /)

    // April is the same contract and the same department and a DIFFERENT period, and it
    // declares 20 on the same code. A screen that reads the list without a period shows both
    // and has no way to say which «D» is this month's.
    expect(
      screen.queryAllByText('20'),
      'April’s declaration is on screen while the period is May — the read carried no period',
    ).toHaveLength(0)

    setPeriod(PRIOR_PERIOD)

    await waitFor(() =>
      expect(
        callsTo('GET', DECLARATIONS).map((call) => call.query.get('period')),
        'changing the period never reached the server — the screen is filtering a list it already had',
      ).toContain(PRIOR_PERIOD),
    )
    await waitFor(() => expect(pageText()).toMatch(/(محسوب عن|الإجمالي عن) 1 /))
    expect(
      screen.queryAllByText('20').length,
      'the period moved to April and April’s 20 heads are not on screen',
    ).toBeGreaterThan(0)
  })

  it('keeps the client’s own vocabulary verbatim and computes no hours from it', async () => {
    serveSeededState()
    mount()
    await waitFor(() => expect(screen.getAllByText(/12\*2/).length).toBeGreaterThan(0))

    const card = mappingCard()
    // `"12*2"` is twelve hours over two shifts — the hours are the FIRST number, and the
    // second is how many shifts of coverage, which multiplies nothing (b6's own reading of
    // spec §2.7). A screen that renders «24 ساعة» beside this code has silently doubled the
    // client's commitment; one that renders 8,928 h — 24 heads × 12 h × 31 days — has
    // computed R-10's `declared_seconds` on a screen that was never given the days.
    expect(card.textContent ?? '', 'the duty string was expanded into hours R-9 was not sent').not.toMatch(
      /24 ساعة|8,928|32,140,800/,
    )

    // And the string itself is the client's, not a normalisation of it and not a token glued
    // to something else. `declared_shift_code` and `duty_string` are two columns because they
    // cannot be one: `code`'s regex forbids `*` outright, so «D» and «12*2» are different
    // facts about the same row — the letter the client's calendar uses and the duty he wrote
    // beside it. The prototype fuses them into «12*2 D», and a fused value is not a value the
    // operator can reconcile against the file he was sent, nor one the mapping editor can key
    // on. So the duty string appears as ITSELF, exactly as `dutyString` accepted it.
    expect(
      screen.getAllByText('12*2').length,
      'the duty string is not rendered as its own value — «12*2» is glued to the shift code beside it',
    ).toBeGreaterThan(0)
    expect(screen.getAllByText('6*1').length).toBeGreaterThan(0)
    expect(
      screen.queryAllByText(/12×2|12x2|12 \* 2/),
      'the duty string was rewritten — the file has to be reconcilable against what the client sent',
    ).toHaveLength(0)
  })

  it('shows an empty state when nothing has been declared for the period', async () => {
    serveSeededState()
    serve('GET', DECLARATIONS, { body: listOf([]) })
    mount()

    // A department whose client has not sent his file yet is the ordinary state of this
    // screen for most of a month. Showing six tokens and a fourteen-day grid over it does
    // not merely mislead — it invites somebody to map a code the client never declared, and
    // the mapping is the judgement the whole variance report rests on.
    // WAIT FOR THE EMPTY STATE ITSELF, not for the absence of the fixture. A `waitFor` on an
    // ABSENCE is satisfied on the first tick — while the table still reads «جارٍ التحميل…» —
    // so it proves nothing about readiness and the assertion below fired against a loading
    // screen. The absence check is kept, after, where it is a real statement (P2-FIX-04).
    await waitFor(() =>
      expect(pageText()).toMatch(/لا توجد بيانات|لا يوجد إعلان|لم يُستورد|لا توجد رموز/),
    )
    expect(
      screen.queryAllByText(/12\*2/),
      'the server declared nothing and the screen showed its fixture anyway',
    ).toHaveLength(0)
  })

  it('shows the API’s Arabic message when the read is refused, and no fixture behind it', async () => {
    serveSeededState()
    serve('GET', DECLARATIONS, { status: 403, body: PERMISSION_DENIED })
    mount()

    // `rostering.declaration.read` is denied to HR, to the client's own representative and
    // to `data_entry` (`api/test/authz/matrix.ts`). The permission column on `ScreenDef`
    // keeps R-9 out of their sidebar, but the sidebar is not the security boundary — the API
    // is — and a screen reached by a bookmark must say what the server said rather than fall
    // back on a plan the client's own rep is not allowed to see.
    await waitFor(() =>
      expect(screen.getAllByText(PERMISSION_DENIED.message_ar).length).toBeGreaterThan(0),
    )
    expect(screen.queryAllByText(/12\*2/)).toHaveLength(0)
  })
})

// ── the preview law (CONVENTIONS §4, gate.md §3.11) ─────────────────────────

describe('the import previews before it writes', () => {
  it('sends the first call with no confirm, and reports that nothing was written', async () => {
    serveSeededState()
    mount()
    await waitFor(() => expect(screen.getAllByText(/12\*2/).length).toBeGreaterThan(0))

    await preview()

    const [post] = callsTo('POST', IMPORT)
    expect(
      post?.query.get('confirm'),
      'the first import already carried confirm=true — there was no preview at all',
    ).toBeNull()

    // The triple is what says which set is being written into. `importDeclarationSchema`
    // makes all three mandatory because the dedup key is
    // `(commercial_contract_id, department_id, period, declared_shift_code)`: an import that
    // named the wrong period would not fail, it would ADD a full second declaration under a
    // month nobody was looking at.
    expect(post?.body?.['commercial_contract_id']).toBe(CONTRACT_ID)
    expect(post?.body?.['department_id']).toBe(DEPT_ID)
    expect(post?.body?.['period']).toBe(PERIOD)
    expect(idempotencyKeyOf(post as Recorded), 'the import went out without an Idempotency-Key').toBeTruthy()

    // `written: false` is the server SAYING it parsed and stopped, and the screen has to
    // repeat it. The prototype answers a re-import with «تمت إعادة الاستيراد بنجاح» after a
    // 700 ms timer — a confirmation of a write that never left the browser.
    expect(previewCard().textContent ?? '', 'the preview does not say that nothing has been written yet').toMatch(
      /لم يُكتب|لن يُكتب|قبل التأكيد|معاينة فقط/,
    )
    expect(
      screen.queryAllByText(/تمت إعادة الاستيراد بنجاح|تم الاستيراد بنجاح/),
      'the screen reported a successful import before anybody confirmed one',
    ).toHaveLength(0)
  })

  it('lists every unmapped code BY NAME with the heads it stands for', async () => {
    serveSeededState()
    mount()
    await waitFor(() => expect(screen.getAllByText(/12\*2/).length).toBeGreaterThan(0))

    await preview()

    // gate.md §3 check 11, verbatim: *import the Maint-style sample; UNMAPPED CODES ARE
    // LISTED BEFORE CONFIRM*. Listed — not counted. `unmapped_codes` is the first field of
    // `DeclarationImportPreview` and it carries the code, the duty string and the heads for
    // exactly this reason: the operator's next act is to decide what «6*1» means internally,
    // and he cannot decide about a number.
    const card = await waitFor(() => previewCard())
    expect(card.textContent ?? '', 'the preview has no unmapped-codes section').toMatch(/رموز غير مربوطة/)

    previewEntrySaying(
      /6\*1/,
      ['N', String(IMPORT_N_HEADS)],
      'no entry names the code the client declared «6*1» under together with the heads it stands ' +
        'for — a code with 11 men behind it and one with none are not the same decision',
    )
    previewEntrySaying(
      /OFF/,
      [String(IMPORT_OFF_HEADS)],
      'the OFF entry does not say how many heads it stands for',
    )

    // And the code that IS translated is not reported as work still to do. «12*2» stands on
    // MHD1 because a human put it there; listing it among the codes to decide about sends the
    // operator to make a judgement that was already made, and the second answer may not match
    // the first.
    //
    // It is IN this card — the diff lists every row, unchanged ones included — so what is
    // asserted is the only thing that could distinguish the two: the entry carrying «12*2»
    // names the pattern it stands on, and does not carry the unmapped mark.
    const mapped = previewEntrySaying(
      /12\*2/,
      [/MHD1/],
      'the preview does not say which pattern «12*2» already stands on',
    )
    expect(
      mapped.textContent ?? '',
      '«12*2» is mapped onto MHD1 and must not be reported as unmapped',
    ).not.toMatch(/غير مربوط/)
  })

  it('leaves the stored declarations untouched until the confirm', async () => {
    serveSeededState()
    mount()
    await waitFor(() => expect(screen.getAllByText(/12\*2/).length).toBeGreaterThan(0))
    const readsBefore = callsTo('GET', DECLARATIONS).length

    await preview()
    await waitFor(() => previewCard())

    // The whole law in one assertion: after the preview call and before the confirm, the
    // table is where it was. Two codes in May, not three; `N` still at the 8 the last import
    // left, not the 11 this file proposes; and not one request that could have changed
    // either.
    expect(confirmCalls(), 'a preview that wrote is not a preview').toHaveLength(0)
    expect(
      writes().filter((call) => call.method !== 'POST' || !IMPORT.test(call.path)),
      'something other than the preview itself was sent before the operator confirmed',
    ).toHaveLength(0)
    expect(stored.filter((row) => row.period === PERIOD)).toHaveLength(2)

    // If the screen re-reads the list here, it must get the same answer — and it must show
    // that answer, not the proposal. `OFF` exists only in the preview until somebody says so.
    expect(
      within(mappingCard()).queryAllByText(/OFF/),
      'a code that has not been confirmed is shown among the stored declarations',
    ).toHaveLength(0)
    expect(
      callsTo('GET', DECLARATIONS)
        .slice(readsBefore)
        .every((call) => call.query.get('period') === PERIOD),
      're-reading after the preview changed the period the list is about',
    ).toBe(true)
  })

  it('names what each row would do — added, changed, unchanged — and never merely says ok', async () => {
    serveSeededState()
    mount()
    await waitFor(() => expect(screen.getAllByText(/12\*2/).length).toBeGreaterThan(0))

    await preview()
    await waitFor(() => previewCard())

    // «A bulk endpoint that only says "ok" is a defect in this repository» (CONVENTIONS §4),
    // and a screen that renders the diff as a single line is the same defect one layer up.
    // The three verdicts differ in what they cost: `unchanged` is a re-upload of a file
    // already accepted, `changed` overwrites a headcount somebody may have quoted against,
    // and `added` brings a code into a period that had none.
    previewEntrySaying(
      /12\*2/,
      [/دون تغيير|بلا تغيير|كما هو/],
      'the preview does not say it would leave the 12×2 row alone',
    )
    previewEntrySaying(
      /6\*1/,
      [/معدَّل|تغيَّر|تعديل/, String(IMPORT_N_HEADS)],
      'the preview does not say the 6×1 row changes, and to what — a verdict without the new ' +
        'headcount is a diff that cannot be checked against the file',
    )
    previewEntrySaying(/OFF/, [/جديد|مضاف|إضافة/], 'the preview does not list the row it would add')

    // `declared_headcount_total` is the server's sum over the file. A screen that adds the
    // column up itself is a screen whose total describes the page (PRD-INV-9, case L2).
    expect(
      screen.queryAllByText(String(DECLARED_TOTAL)).length,
      'the preview does not state the total the server summed',
    ).toBeGreaterThan(0)
  })

  it('confirms with a second call carrying confirm=true, then re-reads the list', async () => {
    serveSeededState()
    mount()
    await waitFor(() => expect(screen.getAllByText(/12\*2/).length).toBeGreaterThan(0))

    await preview()
    await waitFor(() => previewCard())
    const readsBefore = callsTo('GET', DECLARATIONS).length

    fireEvent.click(actionButton(/تأكيد/, 'CONVENTIONS §4 makes the confirm a SECOND call, not a flag on the first'))

    const [confirmed] = await waitFor(() => {
      const posts = confirmCalls()
      if (posts.length === 0) throw new Error('the confirm control sent no POST …/import?confirm=true')
      return posts
    })
    expect(confirmed?.body?.['period'], 'the confirm wrote into a different period than it previewed').toBe(
      PERIOD,
    )
    expect(idempotencyKeyOf(confirmed as Recorded), 'the confirm went out without an Idempotency-Key').toBeTruthy()

    // The table is the source of truth, so the write invalidates it rather than splicing the
    // preview into local state — the preview is what the server SAID it would do, and the
    // list is what it did. They diverge the moment anybody else imports too.
    await waitFor(() =>
      expect(
        callsTo('GET', DECLARATIONS).length,
        'the declaration list was not re-read after the import was confirmed',
      ).toBeGreaterThan(readsBefore),
    )
    await waitFor(() => expect(pageText()).toMatch(/(محسوب عن|الإجمالي عن) 3 /))
    expect(within(mappingCard()).getAllByText(/OFF/).length).toBeGreaterThan(0)
  })

  it('renders a 422 from the import and confirms nothing behind it', async () => {
    serveSeededState()
    serve('POST', IMPORT, { status: 422, body: IMPORT_REJECTED })
    mount()
    await waitFor(() => expect(screen.getAllByText(/12\*2/).length).toBeGreaterThan(0))

    await preview()

    // A duty string the client mistyped — `"12x2"`, `"12*"` — fails `dutyString`'s regex in
    // the pipe, before the service ever runs. The fix is in the file, so the refusal has to
    // reach the operator with the row it is about; a toast that says «حدث خطأ» sends him
    // back to a 2,000-row workbook with nothing to look for.
    await waitFor(() =>
      expect(
        screen.getAllByText(IMPORT_REJECTED.message_ar).length,
        'the import was refused and the operator was not told what the server said',
      ).toBeGreaterThan(0),
    )
    expect(pageText(), 'the refusal does not name the field it is about').toContain('سلسلة الدوام')
    expect(pageText(), 'the technical field path leaked into the refusal').not.toMatch(/rows\.2|duty_string/)

    expect(confirmCalls(), 'a rejected import was confirmed anyway').toHaveLength(0)
    // And the table survives the refusal — losing it means losing the mapping the operator
    // was in the middle of, and the way back to it.
    expect(screen.getAllByText(/12\*2/).length).toBeGreaterThan(0)
  })
})

// ── the mapping (PUT …/{id}/mapping) ────────────────────────────────────────

describe('mapping a code is a policy, never an inference', () => {
  it('offers the patterns the server listed for this department and period', async () => {
    serveSeededState()
    mount()
    await waitFor(() => expect(screen.getAllByText(/12\*2/).length).toBeGreaterThan(0))

    await waitFor(() =>
      expect(
        callsTo('GET', PATTERNS).length,
        'the mapping editor never asked for GET /api/patterns — its options are still PATTERNS from src/data',
      ).toBeGreaterThan(0),
    )

    // BR-14: `period` is mandatory on this query and the API answers `422
    // PatternScopeRequired` without it. `M` is 168 h at Maint and 200 h at GAS in the SAME
    // May 2026 — a selector that offered a bare code would let the operator map «6*1» onto a
    // pattern whose hours belong to another site.
    const [patternsRead] = callsTo('GET', PATTERNS)
    expect(patternsRead?.query.get('period'), 'GET /patterns went out without a period (BR-14)').toBe(PERIOD)
    // Asked by SITE (Q-28): the server's `department` filter is exact and would hide the
    // site-wide patterns; the department narrowing happens on `patternFitsDepartment`.
    expect(patternsRead?.query.get('site'), 'GET /patterns went out without the site').toBe(SITE_ID)

    const select = mappingSelect(/6\*1/)
    const labels = Array.from(select.options).map((option) => option.textContent ?? '')
    expect(labels.join(' '), 'the selector does not offer the patterns the server listed').toMatch(/MHD1/)
    expect(labels.join(' ')).toMatch(/MHD4/)
    for (const invented of PROTOTYPE_ONLY_PATTERNS) {
      expect(
        labels.join(' '),
        `«${invented}» is offered as an internal pattern and the server never listed it`,
      ).not.toContain(invented)
    }
  })

  it('PUTs the pattern id the operator chose — not its code — and re-reads', async () => {
    serveSeededState()
    mount()
    await waitFor(() => expect(screen.getAllByText(/12\*2/).length).toBeGreaterThan(0))

    // The pattern OPTIONS come from a second query (`GET /patterns`); waiting for the
    // declarations to paint says nothing about whether it has resolved. Re-queried inside the
    // wait rather than captured before it, because the select re-renders when the options
    // arrive and a reference taken earlier goes stale (P2-FIX-04).
    const chosen = await waitFor(() => {
      const candidate = mappingSelect(/6\*1/)
      return { select: candidate, value: optionValue(candidate, /MHD4/) }
    })
    fireEvent.change(chosen.select, { target: { value: chosen.value } })

    const [put] = await waitFor(() => {
      const requests = callsTo('PUT', MAPPING)
      if (requests.length === 0) {
        throw new Error(
          'choosing a pattern sent nothing — the mapping is still a useState map that dies with the page',
        )
      }
      return requests
    })

    expect(put?.path, 'the mapping was written against the wrong declaration').toBe(
      `/api/client-roster-declarations/${DECL_N_ID}/mapping`,
    )
    // `putDeclarationMappingSchema` is `{ mapped_pattern_id: id | null }` and `id` is a
    // string of 1..64 — a pattern CODE would satisfy the schema and be stored as a foreign
    // key that resolves to nothing, which is the failure this asserts against.
    expect(put?.body?.['mapped_pattern_id'], 'the mapping carried the pattern code, not its id').toBe(
      MHD4_ID,
    )
    // Nothing else belongs in that body: the schema has no `reason`, and
    // `rostering.declaration.set_mapping` is not in `SENSITIVE_PERMISSIONS`, so a reason
    // field here would be a prompt the API strips and the audit row never stores.
    expect(put?.body?.['reason'], 'the mapping form asked for a reason the API does not take').toBeUndefined()
    expect(idempotencyKeyOf(put as Recorded), 'the mapping went out without an Idempotency-Key').toBeTruthy()

    // `setMapping` returns the row with `mapped_pattern_code` resolved — R-9 shows the
    // operator WHICH pattern he chose, so the confirmation is the code, not a spinner. The
    // select is what is read, not the row's text: every row renders every option, so «MHD4»
    // is in the text of a row that stands on nothing.
    await waitFor(() => {
      const after = mappingSelect(/6\*1/)
      expect(after.value, 'the row did not come back carrying the pattern the operator chose').toBe(
        MHD4_ID,
      )
      expect(after.selectedOptions[0]?.textContent ?? '').toMatch(/MHD4/)
    })
  })

  it('clears a mapping with null, not with the empty string the option carries', async () => {
    serveSeededState()
    mount()
    await waitFor(() => expect(screen.getAllByText(/12\*2/).length).toBeGreaterThan(0))

    const select = mappingSelect(/12\*2/)
    fireEvent.change(select, { target: { value: optionValue(select, /غير مربوط/) } })

    const [put] = await waitFor(() => {
      const requests = callsTo('PUT', MAPPING)
      if (requests.length === 0) throw new Error('clearing the mapping sent nothing')
      return requests
    })

    // The approved `<option value="">— غير مربوط —</option>` is a DOM value, not a domain
    // one. `mapped_pattern_id` is `id.nullable()` and `id` is `z.string().min(1)`, so an
    // empty string is a 422 the operator would read as «the system will not let me undo
    // this» — when undoing a mapping made in error is exactly the thing س62 requires a human
    // to be able to do.
    expect(put?.body?.['mapped_pattern_id'], 'the empty option was submitted as "" rather than null').toBeNull()
    expect(put?.path).toBe(`/api/client-roster-declarations/${DECL_D_ID}/mapping`)
  })

  it('never mints a mapping the operator did not choose', async () => {
    serveSeededState()
    mount()
    await waitFor(() => expect(screen.getAllByText(/12\*2/).length).toBeGreaterThan(0))

    await preview()
    await waitFor(() => previewCard())
    fireEvent.click(actionButton(/تأكيد/, 'the confirm is the write half of the preview law'))
    await waitFor(() => expect(confirmCalls().length).toBeGreaterThan(0))

    // «الترجمة سياسة (س62)» — `DeclarationController.setMapping`'s own comment. A new
    // declaration row always starts `mapped_pattern_id = NULL`, and the importer never
    // guesses: matching «6*1» to a pattern because the strings look alike is precisely the
    // inference that turns a judgement about what the client bought into a coincidence of
    // spelling. So an import, however obliging, sends no mapping.
    expect(
      callsTo('PUT', MAPPING),
      'the import wrote a mapping — translation is a human judgement, not a string match',
    ).toHaveLength(0)

    await waitFor(() => expect(within(mappingCard()).getAllByText(/OFF/).length).toBeGreaterThan(0))
    // Read off the select, not the row's text: «— غير مربوط —» is an OPTION every row
    // carries, so a row that had been mapped behind the operator's back would still say it.
    expect(
      mappingSelect(/OFF/).value,
      'a freshly imported code came back already mapped — the importer guessed a translation',
    ).toBe('')
  })
})

// ── the gap (BR-24) ─────────────────────────────────────────────────────────

describe('the gap between the client’s plan and the roster is the point', () => {
  it('presents the declaration as a coverage commitment with an intentional gap', async () => {
    serveSeededState()
    mount()
    await waitFor(() => expect(screen.getAllByText(/12\*2/).length).toBeGreaterThan(0))

    // THE POSITIVE CONTROL, first half. These words are already in the approved callout's
    // JSX, so this passes today and proves nothing on its own — it is here so the wiring
    // lane cannot drop the framing while replacing the data underneath it.
    const text = pageText()
    expect(text, 'the screen no longer says the two objects are separate by design').toMatch(
      /التزام تغطية|كائنان منفصلان|مقصودة/,
    )
    expect(text, 'the screen no longer says this is a mapping rather than a reconciliation').toMatch(
      /ليست تسوية|وليست تسوية/,
    )

    // Second half — the part a hard-coded sentence cannot satisfy. Maint's client declares
    // 24 of 39 on 12×2 while payroll computes all 39, and BOTH ARE CORRECT: one is what the
    // client bought, the other what the men are owed. So the screen may not render the
    // distance between them as a defect. «نسبة التطابق» is a match rate the prototype
    // computes over invented cells and colours amber below 85 %; «أيام مختلفة» counts the
    // disagreements; and a screen carrying either invites the reader to drive it to zero.
    // The margin is the only figure in the system that says what the deal is worth.
    for (const reconciliation of [
      'نسبة التطابق',
      'أيام مختلفة',
      'الفروقات بين إعلان العميل والإسناد الداخلي',
      'يختلف عن الإسناد الداخلي',
    ]) {
      expect(
        screen.queryAllByText(new RegExp(reconciliation)),
        `«${reconciliation}» frames the client’s commitment as an error to be closed`,
      ).toHaveLength(0)
    }
    expect(text, 'the screen offers to settle the difference').not.toMatch(
      /تسوية الفروقات|مطابقة الإعلان|إغلاق الفجوة|توحيد/,
    )

    // The declared side is the client's own number and nothing else: 24 heads on «12*2»,
    // straight off `DeclarationRow.declared_headcount`. The employed side — 39, and the
    // `roster_seconds` it is measured in — is `GET /roster-variance`'s (`VarianceRow`), which
    // is R-10's endpoint and R-10's screen, gated by `rostering.variance.read`, a permission
    // R-9's row in the registry does not carry. R-9 states the commitment; it does not
    // arithmetic it against anything.
    expect(
      says(rowIn(mappingCard(), /12\*2/, 'the 12×2 declaration is gone'), '24'),
      'the client’s own 24 is not on screen — the commitment is what this screen states',
    ).toBe(true)
    expect(
      callsTo('GET', /^\/api\/roster-variance$/),
      'R-9 read the variance — the employed side belongs to R-10 and to a permission this screen has not got',
    ).toHaveLength(0)
  })

  it('renders no day-by-day agreement the server never sent', async () => {
    serveSeededState()
    mount()
    await waitFor(() => expect(screen.getAllByText(/12\*2/).length).toBeGreaterThan(0))

    // The prototype's centrepiece is a fourteen-day D/N/OFF grid, one row per worker, with
    // every cell that disagrees with an internally computed roster ringed in red. None of it
    // is real: the client's slot comes from `clientSlot()`, which offsets a hard-coded
    // sequence by `Number(jobNo) % length` and then flips about nine per cent of the cells at
    // random through `seeded()`; the internal slot comes from walking `CYCLES` off
    // `PATTERNS`; and the workers come from `employeesByDept('JPMC', 'الصيانة المركزية')`,
    // who are not this department's.
    //
    // Nothing in the three endpoints this screen has can fill that grid. `DeclarationRow` is
    // (code, duty string, headcount, mapping) — the client's own calendar is kept in
    // `raw_source`, which the import ACCEPTS and the service STORES and neither `DeclarationRow`
    // nor the preview rows return. A per-day disagreement rendered over invented cells is not
    // an approximation of the truth; it is a claim about specific men on specific days, and
    // somebody will act on it.
    expect(
      document.querySelectorAll('[class*="ring-red"]'),
      'cells are marked as disagreeing with an internal roster the server never sent',
    ).toHaveLength(0)
    expect(pageText(), 'the legend still explains a mismatch mark that has no data behind it').not.toMatch(
      /D نهاري|N ليلي|— راحة/,
    )
    expect(
      callsTo('GET', /^\/api\/patterns\/[^/]+\/days$/),
      'R-9 walked a pattern’s days to build a comparison the screen is not for',
    ).toHaveLength(0)

    // And nobody's name is on this screen. A declaration is a headcount against a code —
    // the client commits 24 men to a post, not 24 named men — so a per-worker row here
    // attributes a shift to somebody on evidence that does not exist.
    expect(
      screen.queryAllByText(/الرقم الوظيفي/),
      'the screen lists individual workers under a declaration that names none',
    ).toHaveLength(0)
  })
})

// ── the scope pickers cascade ───────────────────────────────────────────────

describe('the scope pickers cascade: client → contract and site → department', () => {
  const GAS_CLIENT_ID = '01JCLIENT0000000000GAS001'
  const GAS_SITE_ID = '01JSITE00000000000GAS0001'
  const GAS_DEPT_ID = '01JDEPT00000000000GAS0001'
  const GAS_CONTRACT_ID = '01JCONTRACT0000000GAS0001'
  const GAS_CLIENT: ClientRow = { ...CLIENT, id: GAS_CLIENT_ID, code: 'GAS', name_ar: 'شركة الغاز' }
  const GAS_SITE: SiteRow = { ...SITE, id: GAS_SITE_ID, client_id: GAS_CLIENT_ID, code: 'GAS', name_ar: 'موقع الغاز' }
  const GAS_DEPARTMENT: DepartmentRow = { ...DEPARTMENT, id: GAS_DEPT_ID, site_id: GAS_SITE_ID, series_id: 'SERIES-GASOPS', name_ar: 'قسم التشغيل' }
  const GAS_CONTRACT: CommercialContractRow = { ...COMMERCIAL_CONTRACT, id: GAS_CONTRACT_ID, series_id: GAS_CONTRACT_ID, client_id: GAS_CLIENT_ID, contract_number: 'GAS-OPS' }
  const GAS_DECLARATION = declaration({
    id: '01JDECL0000000000GAS05G01',
    commercial_contract_id: GAS_CONTRACT_ID,
    department_id: GAS_DEPT_ID,
    declared_shift_code: 'G',
    duty_string: '4*4',
    declared_headcount: 5,
  })

  /** Two clients, each with its own contract, site and department — served the way the API
   *  filters them: `/sites?client=`, `/sites/{id}/departments`, `/clients/{id}/commercial-contracts`. */
  function serveTwoClients() {
    serveSeededState()
    stored.push({ ...GAS_DECLARATION })
    const sites = [SITE, GAS_SITE]
    serve('GET', /^\/api\/clients$/, { body: listOf([CLIENT, GAS_CLIENT]) })
    serve('GET', /^\/api\/sites$/, (req) => {
      const client = req.query.get('client')
      return { body: listOf(sites.filter((s) => !client || s.client_id === client)) }
    })
    serve('GET', /^\/api\/sites\/([^/]+)\/departments$/, (_req, match) => ({
      body: listOf([DEPARTMENT, GAS_DEPARTMENT].filter((d) => d.site_id === match[1])),
    }))
    serve('GET', /^\/api\/clients\/([^/]+)\/commercial-contracts$/, (_req, match) => ({
      body: listOf([COMMERCIAL_CONTRACT, GAS_CONTRACT].filter((c) => c.client_id === match[1])),
    }))
  }

  /** The toolbar `<select>` whose `Control` chip is labelled exactly `label`. */
  function toolbarSelect(label: string): HTMLSelectElement {
    const found = Array.from(document.querySelectorAll<HTMLSelectElement>('select')).find(
      (el) => el.parentElement?.querySelector('span')?.textContent === label,
    )
    if (!found) throw new Error(`R-9 has no «${label}» picker`)
    return found
  }
  const optionLabels = (select: HTMLSelectElement) => Array.from(select.options).map((o) => o.textContent)

  it('lists only the chosen client’s contracts and sites, and only the chosen site’s departments', async () => {
    serveTwoClients()
    mount()
    await waitFor(() => expect(screen.getAllByText(/12\*2/).length).toBeGreaterThan(0))

    expect(optionLabels(toolbarSelect('الموقع'))).toEqual([SITE.name_ar])
    expect(optionLabels(toolbarSelect('العقد'))).toEqual([COMMERCIAL_CONTRACT.contract_number])
    expect(optionLabels(toolbarSelect('القسم'))).toEqual([DEPARTMENT.name_ar])
    expect(screen.queryAllByText('4*4'), 'another client’s declaration is on screen').toHaveLength(0)
  })

  it('choosing another client resets the site, contract and department below it and re-reads', async () => {
    serveTwoClients()
    mount()
    await waitFor(() => expect(screen.getAllByText(/12\*2/).length).toBeGreaterThan(0))

    fireEvent.change(toolbarSelect('العميل'), { target: { value: GAS_CLIENT_ID } })

    await waitFor(() => expect(optionLabels(toolbarSelect('الموقع'))).toEqual([GAS_SITE.name_ar]))
    await waitFor(() => expect(optionLabels(toolbarSelect('القسم'))).toEqual([GAS_DEPARTMENT.name_ar]))
    expect(optionLabels(toolbarSelect('العقد'))).toEqual([GAS_CONTRACT.contract_number])

    await waitFor(() => expect(screen.getAllByText('4*4').length).toBeGreaterThan(0))
    expect(screen.queryAllByText(/12\*2/), 'the first client’s declaration survived the switch').toHaveLength(0)
    const gasRead = callsTo('GET', DECLARATIONS).at(-1)
    expect(gasRead?.query.get('contract')).toBe(GAS_CONTRACT_ID)
    expect(gasRead?.query.get('department')).toBe(GAS_DEPT_ID)
  })

  it('offers a department’s own patterns and the site-wide ones — to every department of the site (Q-28)', async () => {
    const OPS_DEPT_ID = '01JDEPT000000000CEMOPS001'
    const OPS_DEPARTMENT: DepartmentRow = { ...DEPARTMENT, id: OPS_DEPT_ID, series_id: 'SERIES-OPS', name_ar: 'قسم التشغيل' }
    serveSeededState()
    stored.push(declaration({
      id: '01JDECL00000000000OPS05O1',
      department_id: OPS_DEPT_ID,
      declared_shift_code: 'O',
      duty_string: '4*4',
      declared_headcount: 3,
    }))
    patternRows = [
      ...PATTERN_ROWS,
      pattern({ id: '01JPATTERN0000000SITEWIDE', code: 'SITEWIDE', name_ar: 'نمط الموقع كله', scope_department_id: null }),
      pattern({ id: '01JPATTERN00000000OPSONLY', code: 'OPSONLY', name_ar: 'نمط التشغيل', scope_department_id: OPS_DEPT_ID }),
      pattern({ id: '01JPATTERN000000OTHERSITE', code: 'OTHERSITE', name_ar: 'نمط موقع آخر', scope_site_id: '01JSITE00000000000GAS0001', scope_department_id: null }),
    ]
    serve('GET', /^\/api\/sites\/[^/]+\/departments$/, { body: listOf([DEPARTMENT, OPS_DEPARTMENT]) })
    mount()

    const offered = (code: RegExp) => Array.from(mappingSelect(code).options).map((o) => o.textContent ?? '').join(' ')

    // Maintenance: its own patterns and the site-wide one — never operations', never another site's.
    await waitFor(() => expect(offered(/6\*1/)).toMatch(/SITEWIDE/))
    expect(offered(/6\*1/)).toMatch(/MHD1/)
    expect(offered(/6\*1/), 'another department’s pattern is offered').not.toMatch(/OPSONLY/)
    expect(offered(/6\*1/), 'another site’s site-wide pattern is offered').not.toMatch(/OTHERSITE/)

    // Operations: the SAME site-wide pattern, plus operations' own — and none of maintenance's.
    fireEvent.change(toolbarSelect('القسم'), { target: { value: OPS_DEPT_ID } })
    await waitFor(() => expect(offered(/4\*4/)).toMatch(/OPSONLY/))
    expect(offered(/4\*4/), 'the site-wide pattern is missing from the second department').toMatch(/SITEWIDE/)
    expect(offered(/4\*4/), 'maintenance’s pattern is offered to operations').not.toMatch(/MHD1/)
    expect(offered(/4\*4/)).not.toMatch(/OTHERSITE/)
  })
})

// ── entering the client's declaration (Q-30) ────────────────────────────────

/**
 * «إدخال إعلان العميل»: the client's monthly declaration typed or pasted in on R-9, for the
 * (contract, department, period) the toolbar names — previewed, then confirmed with EXACTLY
 * the previewed body. Before this, R-9 could only re-post rows somebody had loaded already.
 *
 * The preview stub answers Maint's fixed preview whatever is posted; these cases are about
 * the body that goes up and the two it is sent as, not about the server's diff.
 */
const enterButton = () => screen.queryByRole('button', { name: /إدخال إعلان العميل/ })
const cell = (label: string, n: number) => screen.getByLabelText(`${label} — الصف ${n}`) as HTMLInputElement
const previewButton = () => screen.getByRole('button', { name: /^معاينة$/ })

async function openEditor() {
  await waitFor(() => expect(enterButton()).not.toBeNull())
  await waitFor(() => expect((enterButton() as HTMLButtonElement).disabled).toBe(false))
  fireEvent.click(enterButton()!)
  await waitFor(() => screen.getByText('رمز العميل غير سلسلة الدوام'))
}

describe('entering the client’s declaration on R-9 (Q-30)', () => {
  it('is offered only with rostering.declaration.import', async () => {
    serveSeededState()
    serve('GET', ME_ROUTE, { body: meWith(['rostering.declaration.read', 'rostering.declaration.set_mapping']) })
    mount()
    await waitFor(() => expect(screen.getAllByText(/12\*2/).length).toBeGreaterThan(0))
    await waitFor(() => expect(callsTo('GET', ME_ROUTE).length).toBeGreaterThan(0))
    expect(enterButton(), 'a reader without the import permission was offered the editor').toBeNull()
  })

  it('offers one way in — no «إعادة استيراد» that re-posts the stored rows against themselves', async () => {
    serveSeededState()
    mount()
    await waitFor(() => expect(enterButton()).not.toBeNull())
    expect(screen.queryByRole('button', { name: /إعادة استيراد/ })).toBeNull()
  })

  it('starts from the stored rows of the scope on screen and explains code vs duty string', async () => {
    serveSeededState()
    mount()
    await openEditor()

    expect(cell('رمز العميل', 1).value).toBe('D')
    expect(cell('سلسلة الدوام', 1).value).toBe('12*2')
    expect(cell('عدد الموظفين المعلن', 1).value).toBe('24')
    expect(cell('رمز العميل', 2).value).toBe('N')
    expect(screen.getByLabelText('نطاق الإعلان').textContent).toContain(PERIOD)
    expect(pageText()).toContain('الاستيراد يضيف ويعدّل فقط — لا يحذف')
    expect(pageText(), 'the old headcount wording is still on screen').not.toMatch(/الرؤوس/)
  })

  it('refuses «12*2» as a client code before anything is sent, and offers to move it', async () => {
    serveSeededState()
    mount()
    await openEditor()

    fireEvent.click(screen.getByRole('button', { name: /إضافة صف/ }))
    fireEvent.change(cell('رمز العميل', 3), { target: { value: '12*2' } })
    fireEvent.change(cell('عدد الموظفين المعلن', 3), { target: { value: '5' } })
    fireEvent.click(previewButton())

    await waitFor(() => screen.getByText(/هذه سلسلة دوام وليست رمز عميل/))
    expect(callsTo('POST', IMPORT), 'an invalid batch reached the API').toHaveLength(0)

    fireEvent.click(screen.getByRole('button', { name: /نقل إلى سلسلة الدوام/ }))
    expect(cell('رمز العميل', 3).value).toBe('')
    expect(cell('سلسلة الدوام', 3).value).toBe('12*2')
  })

  it('refuses a code entered twice before anything is sent', async () => {
    serveSeededState()
    mount()
    await openEditor()

    fireEvent.change(cell('رمز العميل', 2), { target: { value: 'D' } })
    fireEvent.click(previewButton())

    await waitFor(() => screen.getByText(/الرمز مكرر في هذه الدفعة/))
    expect(callsTo('POST', IMPORT)).toHaveLength(0)
  })

  it('pastes from Excel, previews the scope on screen, and confirms EXACTLY the previewed body', async () => {
    serveSeededState()
    mount()
    await openEditor()

    fireEvent.change(screen.getByLabelText('لصق من Excel'), {
      target: { value: `رمز العميل\tسلسلة الدوام\tعدد الموظفين\nN\t6*1\t${IMPORT_N_HEADS}\nOFF\t\t${IMPORT_OFF_HEADS}` },
    })
    fireEvent.click(screen.getByRole('button', { name: /إضافة الصفوف الملصوقة/ }))
    expect(cell('عدد الموظفين المعلن', 2).value, 'a pasted code the table holds takes the pasted values').toBe(String(IMPORT_N_HEADS))
    expect(cell('رمز العميل', 3).value).toBe('OFF')
    fireEvent.change(screen.getByLabelText('مرجع الدفعة'), { target: { value: BATCH_REF } })

    fireEvent.click(previewButton())
    await waitFor(() => previewCard())
    expect(screen.queryByText('رمز العميل غير سلسلة الدوام'), 'the editor stayed open over the preview').toBeNull()

    const [previewed] = callsTo('POST', IMPORT)
    expect(previewed?.query.get('confirm')).toBeNull()
    expect(previewed?.body).toMatchObject({
      commercial_contract_id: CONTRACT_ID,
      department_id: DEPT_ID,
      period: PERIOD,
      import_batch_ref: BATCH_REF,
      rows: [
        { declared_shift_code: 'D', duty_string: '12*2', declared_headcount: 24 },
        { declared_shift_code: 'N', duty_string: '6*1', declared_headcount: IMPORT_N_HEADS },
        { declared_shift_code: 'OFF', duty_string: null, declared_headcount: IMPORT_OFF_HEADS },
      ],
    })
    for (const r of (previewed?.body?.['rows'] ?? []) as Record<string, unknown>[]) {
      expect(r, 'the import carried a mapping — mapping is the mapping table’s, never the import’s').not.toHaveProperty('mapped_pattern_id')
    }

    fireEvent.click(actionButton(/تأكيد/, 'the entered declaration is written only by the confirm'))
    const [confirmed] = await waitFor(() => {
      const posts = confirmCalls()
      if (posts.length === 0) throw new Error('no confirm was sent')
      return posts
    })
    // OFF exists in no stored row, so a confirm rebuilt from the table could not carry it.
    expect(confirmed?.body, 'the confirm did not post the body the operator previewed').toEqual(previewed?.body)
    expect(callsTo('PUT', MAPPING), 'entering a declaration mapped a code').toHaveLength(0)
  })

  it('says by name which stored codes an entered batch leaves untouched', async () => {
    serveSeededState()
    mount()
    await openEditor()

    fireEvent.click(screen.getByRole('button', { name: 'حذف الصف 2' }))
    expect(within(screen.getByTestId(TESTIDS.r9.dialogKeptCodes)).getByText('N')).toBeTruthy()

    fireEvent.click(previewButton())
    await waitFor(() => previewCard())
    const kept = within(previewCard()).getByTestId(TESTIDS.r9.previewKeptCodes)
    expect(kept.textContent).toMatch(/تبقى كما هي/)
    expect(within(kept).getByText('N')).toBeTruthy()
    expect((callsTo('POST', IMPORT)[0]?.body?.['rows'] as unknown[]).length, 'the removed row was sent').toBe(1)
  })

  it('enters a first declaration into a period that has none', async () => {
    serveSeededState()
    const EMPTY_PERIOD = '2026-06'
    mount()
    await waitFor(() => expect(screen.getAllByText(/12\*2/).length).toBeGreaterThan(0))
    setPeriod(EMPTY_PERIOD)
    await waitFor(() => expect(callsTo('GET', DECLARATIONS).some((c) => c.query.get('period') === EMPTY_PERIOD)).toBe(true))
    await waitFor(() => expect(screen.queryAllByText(/12\*2/)).toHaveLength(0))

    await openEditor()
    expect(cell('رمز العميل', 1).value, 'an empty period starts from one empty line').toBe('')
    fireEvent.change(cell('رمز العميل', 1), { target: { value: 'D' } })
    fireEvent.change(cell('عدد الموظفين المعلن', 1), { target: { value: '9' } })
    fireEvent.click(previewButton())

    await waitFor(() => expect(callsTo('POST', IMPORT).length).toBe(1))
    expect(callsTo('POST', IMPORT)[0]?.body).toMatchObject({
      period: EMPTY_PERIOD,
      rows: [{ declared_shift_code: 'D', duty_string: null, declared_headcount: 9 }],
    })
  })
})
