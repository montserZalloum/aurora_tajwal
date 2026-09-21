import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  AssignmentOverlapDetails,
  AssignmentRow,
  ErrorEnvelope,
  FieldError,
  PatternRow,
  PersonListRow,
  PutAssignmentResult,
  SiteRow,
} from '@tajwal/contracts'
import R05AssignmentTimeline from '../../src/pages/roster/R05AssignmentTimeline'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'

/**
 * R-5 «خط زمن الإسنادات» against the real API (phase-2 spec §2.2, §4 and §5).
 *
 * The screen is one idea: an employee's month is THE SUM OF HIS SEGMENTS, and a segment is
 * a dated half-open range `[valid_from, valid_to)` that is OPEN-ENDED until somebody closes
 * it — «يضل ماشي عليه لحد ما أجي أغيّره» (third meeting §3.1, `pattern_assignment`'s own
 * table comment in migration 0200). Two segments of one contract may never cover the same
 * day: `PRD-INV-3` is an `EXCLUDE USING gist` in the database, translated by the API into
 * `409 AssignmentOverlap` carrying the conflicting segment in `details`, and NEVER
 * pre-checked in TypeScript (`assignment.service.ts`: "no `SELECT` ever precedes a write to
 * decide whether it is allowed"). A `valid_from` strictly inside a standing segment is not
 * a collision at all — it SPLITS it: the standing segment's `valid_to` becomes the split
 * date and a new segment opens on it, one transaction, both rows returned.
 *
 * This file automates gate.md §3 check 5 verbatim — *"R-5: drag a segment boundary to the
 * 16th on one employee; two segments appear; drag another segment to overlap; the 409
 * message names the conflicting segment and nothing moved"* — plus the parts of §5's R-5
 * bullet a human would otherwise walk by hand: `useAssignments()`, `usePutAssignment()`,
 * the close action, the open-ended rendering, and the LTR day axis inside the RTL page
 * (PRD §6.0(3), README §5).
 *
 * The screen is approved UI (PD-6): it is wired in place, never rewritten. Today it reads
 * `ASSIGNMENTS`, `PATTERNS`, `CYCLES` and `USERS` from `src/data` — plus its own
 * module-level `CONFLICT_DEMO`, a segment nobody ever filed, invented so "the conflict
 * -detection UI has something to show" — detects overlaps in the BROWSER by comparing
 * dates it holds in `useState`, and "splits" a segment by `setAssignments` with a
 * `SPLIT-<date>` id that no server has ever heard of. Every assertion below fails against
 * that, and that is the point: the browser is not the authority on `PRD-INV-3`, the
 * database is, and a screen that decides overlaps for itself will one day say yes where
 * the `EXCLUDE` says no — with the roster already redrawn on screen.
 *
 * Written red for the wiring lane; made green by `app/src/api/rostering.ts` +
 * `R05AssignmentTimeline.tsx`.
 *
 * Five choices worth stating once (the same five a01.spec.tsx states, for the same reasons):
 *
 *   `fetch` is stubbed with `vi.stubGlobal`, not msw — msw is not installed, and the
 *   sixteen phase-1 page specs already share this pattern. Each reply is built INSIDE the
 *   mock so every call gets a fresh `Response`; a body stream can be consumed once.
 *
 *   No `app/src/api/rostering.ts` is imported. That module does not exist yet — the wiring
 *   lane creates it — and importing it would break `pnpm typecheck`, which is part of the
 *   gate. A spec that cannot compile is not a red test, it is a broken build. So the PAGE
 *   is imported and `fetch` is stubbed underneath it.
 *
 *   Every payload is the shape the server really sends, read off the landed code:
 *   `AssignmentRow`, `PutAssignmentResult`, `AssignmentOverlapDetails`, `PatternRow` and
 *   `PersonListRow` are imported from `@tajwal/contracts` rather than retyped;
 *   `GET /assignments` answers in the `{rows, total_row_count, totals}` envelope
 *   `AssignmentController.list` builds (CONVENTIONS §4, INV-9) — it is NOT a bare array;
 *   `PUT /assignments` answers with `{segments, outcome}` and takes
 *   `employment_contract_id` / `roster_pattern_id`, which is PD-77's correction of spec
 *   §4's prose table (`contract_id`/`pattern_id` — those names are in no schema);
 *   the 409 and the 422 are `assignment-support.ts`'s envelopes, Arabic message included,
 *   verbatim.
 *
 *   No case asks for a REASON on any of R-5's writes, and that is deliberate.
 *   `putAssignmentSchema` and `closeAssignmentSchema` both declare
 *   `reason: reasonText.nullable().default(null)`, and neither `rostering.assignment.write`
 *   nor `rostering.assignment.close` is in `SENSITIVE_PERMISSIONS` (`api/test/authz/
 *   matrix.ts` — `rostering.flip.confirm` is, and R-6's spec asserts its prompt). Demanding
 *   a reason here would send the wiring lane to build a required field the API is happy
 *   without, and would put a gate between a supervisor and the daily act on site.
 *
 *   The dates are computed from the clock. The fixture hangs off the wall calendar's YEAR
 *   because the prototype pins its axis to a literal `const YEAR = 2026` and clips
 *   everything outside it; a fixture written in 2026 literals would stop being a statement
 *   about the SCREEN the moment the year turns. «the 16th» is gate §3.5's own day, and
 *   06-16 is the day the seed's own second segments start.
 *
 * New surface this file names (the prototype draws bars as unlabelled coloured `<button>`s
 * — the pattern code, no dates — and offers no way to close a segment at all, so these
 * accessible names ARE part of the specification the wiring lane must build):
 *
 *   **Every segment bar is a control whose ACCESSIBLE NAME states its range** — its
 *   pattern code, its `valid_from` as dd/MM/yyyy (`fmtDate`, DS-51, the format every other
 *   screen uses), and then either its `valid_to` as dd/MM/yyyy or the word «مفتوح» when
 *   `valid_to` is null. A bar is otherwise a rectangle of colour: unreachable by keyboard,
 *   unreadable by a screen reader, and — the reason it matters here — indistinguishable
 *   between "ends on the 31st of December" and "has no end", which is the one distinction
 *   this table exists to carry. This file locates every bar by that name.
 *
 *   **«إغلاق المقطع»** closes a segment, with the date in a field labelled «تاريخ الإغلاق»
 *   (exclusive: the last covered day is the day before). §4 gives R-5
 *   `POST /assignments/{id}/close` and INV-10 forbids the delete it stands in for.
 *
 * The split panel keeps the labels the approved layout already gives it — «تاريخ التقسيم»
 * and «نمط المقطع الثاني» — and the split control keeps the name «تقسيم المقطع».
 *
 * The two positive controls, stated so a later reader can check they are still paired:
 *
 *   **Open vs closed.** «an open-ended segment renders as OPEN» passes if the screen
 *   stamped «مفتوح» on every bar it draws. It is paired with «two segments appear», which
 *   fails in that case: the first half of a split must state the day it closes and must NOT
 *   say «مفتوح». One without the other proves nothing.
 *
 *   **The refusal names the segment.** «the 409 renders inline» passes if the screen prints
 *   one canned Arabic sentence about overlaps. It is paired with two refusals that name
 *   DIFFERENT standing segments — `A1` in the split refusal, `A2` in the close refusal —
 *   and each asserts the code and the dates of the segment that is actually in the way, so
 *   a fixed string satisfies neither.
 *
 * Q-P2-1, OPEN — the one behaviour here nobody has ratified. A `PUT /assignments` whose
 * `valid_from` EQUALS the standing segment's own `valid_from` is refused with
 * `409 AssignmentOverlap` naming that standing segment (PD-90). It is not a split: the
 * shrink would set the segment's `valid_to` to its own `valid_from` and trip migration
 * 0200's `pattern_assignment_valid_range` CHECK. It is reachable from this screen by
 * dragging a boundary onto the day the segment begins — a gesture with no client-side
 * calendar to stop it — and the case below asserts the SHIPPED behaviour: the write goes,
 * the server refuses, the refusal is rendered, nothing moves. The project owner may yet
 * prefer replace-in-place (the standing segment re-pointed at the new pattern rather than
 * refused), in which case this case changes and the service changes with it. It is asserted
 * here rather than left unwritten because an unwritten answer is the one the wiring lane
 * invents, and a browser-side guard that silently disables the control would hide the
 * question instead of answering it.
 *
 * Two mechanics, stated so they are not mistaken for design:
 *
 *   The gate's «drag» is performed through the split panel. jsdom has no layout —
 *   `getBoundingClientRect()` is all zeros, which is exactly what `splitDateAtPointer`
 *   divides by — so a pointer-position drag cannot be exercised in this environment at
 *   all. What the drag MEANS to the server is a `PUT` carrying the split date, and that is
 *   what is asserted; the pixel half belongs to the manual walk in gate.md §3.
 *
 *   `GET /persons`, `GET /patterns` and `GET /sites` are stubbed and barely asserted.
 *   `AssignmentRow` carries no person name and no site — the row-group header of §5's
 *   "per-employee calendar strip … site colour on the row-group header (DS-53)" cannot be
 *   built from `/assignments` alone — so the routes are here for a wiring that reaches for
 *   them, not to specify which one it picks.
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const R5 = screenDef('R-5')

// ── dates ───────────────────────────────────────────────────────────────────

const pad = (n: number) => String(n).padStart(2, '0')
const iso = (year: number, month: number, day: number) => `${year}-${pad(month)}-${pad(day)}`

const YEAR = new Date().getFullYear()

/** The standing segment's first day, and the day the Phosphate yearly plan opens. */
const JAN_1 = iso(YEAR, 1, 1)
/** gate.md §3.5's own day: «drag a segment boundary to the 16th». */
const JUN_16 = iso(YEAR, 6, 16)
const APR_1 = iso(YEAR, 4, 1)
const SEP_1 = iso(YEAR, 9, 1)
const OCT_1 = iso(YEAR, 10, 1)
const NOV_1 = iso(YEAR, 11, 1)
/** The yearly plan runs 403 days: 1 January → 7 February of the following year. */
const PLAN_END = iso(YEAR + 1, 2, 7)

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

const PERSON_FIRAS = '01JPERSON0000000000FIRAS1'
const PERSON_NADER = '01JPERSON0000000000NADER1'
const PERSON_IYAD = '01JPERSON00000000000IYAD1'

const CONTRACT_FIRAS = '01JEMPCONTRACT00000FIRAS1'
const CONTRACT_NADER = '01JEMPCONTRACT00000NADER1'
const CONTRACT_IYAD = '01JEMPCONTRACT000000IYAD1'

const DEPT_MINING = '01JDEPARTMENT00000MINING1'
const DEPT_SAFETY = '01JDEPARTMENT00000SAFETY1'
const DEPT_MAINT = '01JDEPARTMENT000000MAINT1'
const SITE_JPMC = '01JSITE000000000000JPMC01'
const CYCLE_PHOSPHATE = '01JCYCLE00000000PHOSPHAT1'

const PATTERN_A1 = '01JROSTERPATTERN0000000A1'
const PATTERN_A2 = '01JROSTERPATTERN0000000A2'
const PATTERN_B1 = '01JROSTERPATTERN0000000B1'

const SEG_FIRAS = '01JASSIGNMENT000000FIRAS1'
const SEG_NADER_EARLY = '01JASSIGNMENT000000NADER1'
const SEG_NADER_LATE = '01JASSIGNMENT000000NADER2'
const SEG_IYAD = '01JASSIGNMENT0000000IYAD1'
/** The id the stub gives a segment `PUT /assignments` opens. */
const SEG_OPENED = '01JASSIGNMENT00000OPENED1'

const FIRAS = 'فراس هيثم الجعافرة'
const NADER = 'نادر شفيق البلوي'
const IYAD = 'إياد رفعت التلهوني'

const PEOPLE_NAMES = [FIRAS, NADER, IYAD]

/**
 * On screen today and absent from the server's answer — the fallback detector. The first
 * two are employees `packages/seed-data` generates and `ASSIGNMENTS` files segments for;
 * the last two are `PATTERNS` names the prototype prints in its own legend. CONVENTIONS §6
 * is explicit that a wired screen DELETES its fake-data fallback rather than commenting it
 * out, and a roster is why: a timeline that quietly falls back on the seed puts men on
 * patterns nobody assigned them to, with nothing on screen to tell the two apart.
 */
const PROTOTYPE_ONLY = ['ماهر عوض الرياحي', 'عادل علي المجالي', 'سمنترا — الإنتاج', 'الشت داون — مستمر']

const person = (
  id: string,
  jobNumber: string,
  nameAr: string,
): PersonListRow => ({
  id,
  master_job_number: jobNumber,
  name_ar: nameAr,
  status: 'active',
  sites: [SITE_JPMC],
  attendance_types: ['شفتات'],
  tags: [],
  merged: false,
})

const PERSON_ROWS: PersonListRow[] = [
  person(PERSON_FIRAS, '90114', FIRAS),
  person(PERSON_NADER, '90121', NADER),
  person(PERSON_IYAD, '90136', IYAD),
]

/**
 * The Phosphate crews as `roster_pattern` rows.
 *
 * `period_seconds`, `work_days`, `rest_days` and `boundary_split_days` are R-3's and R-4's
 * numbers, not R-5's — nothing on this screen reads one of them — but a fixture number that
 * nobody reads is still a number a later reader will believe, so each is read off the corpus
 * itself, `api/test/fixtures/p2/phosphate-roster-2026.json`, over the 403 days that file
 * covers (`range`: 2026-01-01 → 2027-02-07, the same span `period_start`/`period_end`
 * declare here):
 *
 *   | crew | `total_seconds` |    h |  work |  rest | `six_hour_day_count` |
 *   |------|-----------------|------|-------|-------|----------------------|
 *   | A1   |       8,769,600 | 2436 |   232 |   171 |                   58 |
 *   | A2   |       8,769,600 | 2436 |   203 |   200 |                    0 |
 *   | B1   |       8,640,000 | 2400 |   229 |   174 |                   58 |
 *
 * The work/rest counts are that pattern's `seconds` array partitioned on `> 0`; the last
 * column is gate.md §2's own «A1 58/58, B1 58/58, A2 0/58», which is why A2 carries a zero
 * where a plausible-looking fixture would have carried 58 three times.
 *
 * Not used, and named here so it is not reached for by mistake: A1's twelve monthly المطلوب
 * values for 2026 — 168·168·198·192·198·168·168·186·192·204·174·168 (gate.md §2) — sum to
 * 2,184 h, but that is the CALENDAR YEAR. `period_seconds` is the Σ over the row's own
 * declared period, which is 403 days long and 2,436 h.
 */
type PatternFigures = Pick<
  PatternRow,
  'period_seconds' | 'work_days' | 'rest_days' | 'boundary_split_days'
>

const pattern = (
  id: string,
  code: string,
  nameAr: string,
  departmentId: string,
  figures: PatternFigures,
): PatternRow => ({
  id,
  legal_entity_id: 'TAJWAL',
  scope_site_id: SITE_JPMC,
  scope_department_id: departmentId,
  code,
  name_ar: nameAr,
  name_en: null,
  period_kind: 'yearly_plan',
  period_start: JAN_1,
  period_end: PLAN_END,
  generated_from_cycle_id: CYCLE_PHOSPHATE,
  generator_version: 1,
  crew_offset: 0,
  sliced_from_pattern_id: null,
  authored: false,
  person_id: null,
  dedup_of_pattern_id: null,
  ...figures,
  retired_at: null,
  created_by: 'seed',
  created_at: `${JAN_1}T05:00:00.000Z`,
})

const PATTERN_ROWS: PatternRow[] = [
  pattern(PATTERN_A1, 'A1', 'الفوسفات A1 — صباحي', DEPT_MINING, {
    period_seconds: 8_769_600,
    work_days: 232,
    rest_days: 171,
    boundary_split_days: 58,
  }),
  pattern(PATTERN_A2, 'A2', 'الفوسفات A2 — مسائي', DEPT_MINING, {
    period_seconds: 8_769_600,
    work_days: 203,
    rest_days: 200,
    boundary_split_days: 0,
  }),
  pattern(PATTERN_B1, 'B1', 'الفوسفات B1 — أسبوعي', DEPT_SAFETY, {
    period_seconds: 8_640_000,
    work_days: 229,
    rest_days: 174,
    boundary_split_days: 58,
  }),
]

const patternCodeOf = (id: string) => PATTERN_ROWS.find((row) => row.id === id)?.code ?? '؟'

/**
 * The one site all three contracts sit at. Every `PersonListRow` above declares
 * `sites: [SITE_JPMC]` — a site *id*, not a name — so a catalogue that answered with an
 * empty list would leave that id resolving to nothing and DS-53's «site colour on the
 * row-group header» with no colour to put there. `tone` is the field that colour comes
 * from (`SiteRow`, `org.ts`). Nothing below asserts on it: this row exists so a wiring
 * that reaches for the catalogue finds the site its people say they work at, and its
 * name is the corpus's own rather than an invented one.
 */
const JPMC: SiteRow = {
  id: SITE_JPMC,
  legal_entity_id: 'TAJWAL',
  client_id: '01JCLIENT0000000000JPMC01',
  code: 'JPMC',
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
  created_at: `${JAN_1}T05:00:00.000Z`,
}

/** Which person a contract belongs to — `AssignmentRepository.lookupContractPerson`. */
const PERSON_BY_CONTRACT: Record<string, string> = {
  [CONTRACT_FIRAS]: PERSON_FIRAS,
  [CONTRACT_NADER]: PERSON_NADER,
  [CONTRACT_IYAD]: PERSON_IYAD,
}

/**
 * `pattern_assignment` rows exactly as `AssignmentController.list` returns them: snake_case,
 * `pattern_code` joined in, `valid_to` NULL for an open segment, no delete column anywhere
 * (INV-10).
 *
 * فراس holds ONE open-ended segment: the shape gate §3.5 drags a boundary into, and the
 * shape `PRD-INV-3` is hardest on — an unbounded `daterange` blocks every later start until
 * something closes it.
 *
 * نادر holds TWO segments with a GAP between April and September. The gap is the point: a
 * boundary dragged across it lands on a date no segment covers, so the API does not split
 * anything — it opens a new range, and the `EXCLUDE` then answers for whatever that range
 * collides with. That is the second half of gate §3.5, and it cannot be staged on a
 * contract whose segments already meet.
 */
const FIRAS_OPEN: AssignmentRow = {
  id: SEG_FIRAS,
  legal_entity_id: 'TAJWAL',
  person_id: PERSON_FIRAS,
  employment_contract_id: CONTRACT_FIRAS,
  department_id: DEPT_MINING,
  roster_pattern_id: PATTERN_A1,
  pattern_code: 'A1',
  valid_from: JAN_1,
  valid_to: null,
  reason: 'إسناد أولي — الخطة السنوية للفوسفات',
  flip_event_id: null,
  created_by: 'seed',
  created_at: `${JAN_1}T05:00:00.000Z`,
}

const NADER_EARLY: AssignmentRow = {
  ...FIRAS_OPEN,
  id: SEG_NADER_EARLY,
  person_id: PERSON_NADER,
  employment_contract_id: CONTRACT_NADER,
  department_id: DEPT_SAFETY,
  roster_pattern_id: PATTERN_B1,
  pattern_code: 'B1',
  valid_from: JAN_1,
  valid_to: APR_1,
  reason: 'إسناد أولي — السلامة العامة',
}

const NADER_LATE: AssignmentRow = {
  ...NADER_EARLY,
  id: SEG_NADER_LATE,
  roster_pattern_id: PATTERN_A2,
  pattern_code: 'A2',
  valid_from: SEP_1,
  valid_to: null,
  reason: 'عودة من إعارة — إسناد مفتوح',
}

const IYAD_OPEN: AssignmentRow = {
  ...FIRAS_OPEN,
  id: SEG_IYAD,
  person_id: PERSON_IYAD,
  employment_contract_id: CONTRACT_IYAD,
  department_id: DEPT_MAINT,
  roster_pattern_id: PATTERN_A2,
  pattern_code: 'A2',
  valid_from: JAN_1,
  valid_to: null,
  reason: 'إسناد أولي — الصيانة المركزية',
}

const SEEDED_SEGMENTS: AssignmentRow[] = [FIRAS_OPEN, NADER_EARLY, NADER_LATE, IYAD_OPEN]

/** The list envelope every list endpoint returns (CONVENTIONS §4, `ListResponse`). */
const listOf = <T,>(rows: readonly T[]) => ({
  rows,
  // Option-source lists are small here; the assignment table uses `assignmentListOf` below
  // so its page rows and full-set totals remain visibly distinct.
  total_row_count: rows.length,
  totals: {},
})

const assignmentListOf = (
  rows: readonly AssignmentRow[],
  totalRows: readonly AssignmentRow[] = rows,
) => ({
  rows,
  total_row_count: totalRows.length,
  totals: { distinct_person_count: new Set(totalRows.map((row) => row.person_id)).size },
})

/** `assignment-support.ts`'s `assignmentOverlapError`, envelope and Arabic message verbatim. */
function overlapEnvelope(contractId: string, conflicting: AssignmentRow): ErrorEnvelope {
  const details: AssignmentOverlapDetails = {
    employment_contract_id: contractId,
    conflicting_segment: {
      id: conflicting.id,
      roster_pattern_id: conflicting.roster_pattern_id,
      pattern_code: conflicting.pattern_code,
      valid_from: conflicting.valid_from,
      valid_to: conflicting.valid_to,
    },
  }
  const who = `${conflicting.pattern_code} (#${conflicting.id}, ${conflicting.valid_from} → ${
    conflicting.valid_to ?? '∞'
  })`
  return {
    code: 'AssignmentOverlap',
    message_ar: `المقطع المطلوب يتعارض مع مقطع قائم على العقد ${contractId}: ${who}`,
    message_en:
      `the requested segment overlaps a segment already on file for contract ${contractId}: ${who}`,
    details: details as unknown as Record<string, unknown>,
    trace_id: '01JTRACE00000000000000409',
  }
}

/**
 * Migration 0200's `pattern_assignment_contract_guard`, as `withAssignmentWrite` translates
 * it: `restrict_violation` → `422 ValidationFailed` with a field error bound to
 * `department_id`. The trigger compares `IS DISTINCT FROM`, so a body that simply OMITS the
 * department — and `putAssignmentSchema` defaults it to `null` — is refused exactly like one
 * that names the wrong department.
 */
const DEPARTMENT_MISMATCH_FIELDS: FieldError[] = [
  {
    path: 'department_id',
    code: 'department_mismatch',
    message_en:
      `assignment names department ∅ but contract ${CONTRACT_IYAD} belongs to department ` +
      `${DEPT_MAINT} (third meeting §3.1: one contract, one department, one roster)`,
    message_ar: 'قسم المقطع لا يطابق قسم العقد',
  },
]

const DEPARTMENT_MISMATCH: ErrorEnvelope = {
  code: 'ValidationFailed',
  message_ar: 'قسم المقطع لا يطابق قسم العقد — يجب أن يكون المقطع في قسم العقد نفسه',
  message_en: `request body failed validation: department_id: ${DEPARTMENT_MISMATCH_FIELDS[0]!.message_en}`,
  details: { fields: DEPARTMENT_MISMATCH_FIELDS },
  trace_id: '01JTRACE00000000000000422',
}

/** `PermissionGuard`'s 403 (`platform/http/permission.guard.ts`), envelope verbatim. */
const PERMISSION_DENIED: ErrorEnvelope = {
  code: 'PermissionDenied',
  message_ar: 'ليست لديك صلاحية لهذا الإجراء',
  message_en: 'this action requires one of: rostering.assignment.read',
  details: { required: ['rostering.assignment.read'] },
  trace_id: '01JTRACE00000000000000403',
}

/** The 404 `notFoundOn404` translates a service's "does not exist" into. */
const notFound = (entity: string, id: string): ErrorEnvelope => ({
  code: 'NotFoundException',
  message_ar: 'المورد غير موجود',
  message_en: `${entity} ${id} does not exist`,
  details: {},
  trace_id: '01JTRACE00000000000000404',
})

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
/** Mutable per test: the write endpoints edit it, so a refetch sees the segments as the
 *  server now holds them rather than as the test set them up. */
let segments: AssignmentRow[] = []

/** Later registrations win, so a test can override a default without unstubbing. */
function serve(method: string, path: RegExp, reply: Route['reply']) {
  routes.unshift({ method, path, reply })
}

beforeEach(() => {
  routes = []
  calls = []
  segments = SEEDED_SEGMENTS.map((row) => ({ ...row }))

  vi.stubGlobal(
    'fetch',
    vi.fn((input: unknown, init: RequestInit = {}) => {
      const url = new URL(String(input), 'http://tajwal.test')
      const recorded: Recorded = {
        method: (init.method ?? 'GET').toUpperCase(),
        path: url.pathname,
        query: url.searchParams,
        body:
          typeof init.body === 'string'
            ? (JSON.parse(init.body) as Record<string, unknown>)
            : undefined,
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
            message_en: `r05.spec.tsx has no route for ${recorded.method} ${recorded.path}`,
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

/** Above every real `valid_to`: what `daterange(valid_from, NULL)` means — unbounded. */
const OPEN_ENDED = '9999-12-31'

/** The segment covering `onDate` — `AssignmentRepository.findCoveringSegment`, half-open. */
const coveringSegment = (contractId: string, onDate: string) =>
  segments.find(
    (row) =>
      row.employment_contract_id === contractId &&
      row.valid_from <= onDate &&
      (row.valid_to === null || onDate < row.valid_to),
  )

/** What the `EXCLUDE USING gist` refuses: `daterange && daterange` on one contract. */
const overlappingSegment = (
  contractId: string,
  from: string,
  to: string | null,
  excludeId?: string,
) =>
  segments.find(
    (row) =>
      row.employment_contract_id === contractId &&
      row.id !== excludeId &&
      from < (row.valid_to ?? OPEN_ENDED) &&
      (to ?? OPEN_ENDED) > row.valid_from,
  )

function serveSeededState() {
  serve('GET', /^\/api\/assignments$/, (req) => {
    // The server owns the filter (`listAssignmentsQuerySchema`): `contract`, `person`,
    // `department`, `period`. A FILTER only, never a join key (INV-8).
    const contract = req.query.get('contract')
    const personId = req.query.get('person')
    const department = req.query.get('department')
    const period = req.query.get('period')
    const fullRows = segments.filter((row) => {
      const monthStart = period ? `${period}-01` : null
      const monthEnd = monthStart
        ? iso(Number(period?.slice(0, 4)), Number(period?.slice(5, 7)) + 1, 1)
        : null
      return (
        (!contract || row.employment_contract_id === contract) &&
        (!personId || row.person_id === personId) &&
        (!department || row.department_id === department) &&
        (!monthStart ||
          !monthEnd ||
          (row.valid_from < monthEnd && (row.valid_to ?? OPEN_ENDED) > monthStart))
      )
    })
    const page = Number(req.query.get('page') ?? '1')
    const limit = Number(req.query.get('limit') ?? '50')
    const start = Math.max(0, (page - 1) * limit)
    return { body: assignmentListOf(fullRows.slice(start, start + limit), fullRows) }
  })

  /**
   * `AssignmentRepository.put`, mechanism for mechanism: find the covering segment, refuse
   * a `valid_from` equal to its start (PD-90), otherwise shrink-and-open or plain-open, and
   * let the range decide the rest. Written out rather than hard-coded per test because the
   * SEQUENCE is what R-5 has to survive — a split, then a read, then a refusal on the
   * result of the split — and a stub that answers each call in isolation cannot stage that.
   */
  serve('PUT', /^\/api\/assignments$/, (req) => {
    const body = req.body ?? {}
    const contractId = String(body['employment_contract_id'] ?? '')
    const from = String(body['valid_from'] ?? '')
    const to = (body['valid_to'] as string | null | undefined) ?? null
    const patternId = String(body['roster_pattern_id'] ?? '')
    const covering = coveringSegment(contractId, from)

    if (covering && covering.valid_from === from) {
      return { status: 409, body: overlapEnvelope(contractId, covering) }
    }
    const blocked = overlappingSegment(contractId, from, to, covering?.id)
    if (blocked) return { status: 409, body: overlapEnvelope(contractId, blocked) }

    const opened: AssignmentRow = {
      id: SEG_OPENED,
      legal_entity_id: 'TAJWAL',
      person_id: PERSON_BY_CONTRACT[contractId] ?? '',
      employment_contract_id: contractId,
      department_id: (body['department_id'] as string | null | undefined) ?? null,
      roster_pattern_id: patternId,
      pattern_code: patternCodeOf(patternId),
      valid_from: from,
      valid_to: to,
      reason: (body['reason'] as string | null | undefined) ?? null,
      flip_event_id: null,
      created_by: 'supervisor',
      created_at: new Date().toISOString(),
    }

    if (!covering) {
      segments = [...segments, opened]
      const result: PutAssignmentResult = { segments: [opened], outcome: 'opened' }
      return { body: result }
    }

    const shrunk: AssignmentRow = { ...covering, valid_to: from }
    segments = [...segments.map((row) => (row.id === covering.id ? shrunk : row)), opened]
    const result: PutAssignmentResult = { segments: [shrunk, opened], outcome: 'split' }
    return { body: result }
  })

  /** `AssignmentRepository.close`: sets `valid_to` and KEEPS the row (INV-10). */
  serve('POST', /^\/api\/assignments\/([^/]+)\/close$/, (req, match) => {
    const id = match[1] ?? ''
    const found = segments.find((row) => row.id === id)
    if (!found) return { status: 404, body: notFound('pattern_assignment', id) }
    const to = String(req.body?.['valid_to'] ?? '')
    const blocked = overlappingSegment(found.employment_contract_id, found.valid_from, to, id)
    if (blocked) return { status: 409, body: overlapEnvelope(found.employment_contract_id, blocked) }
    const closed: AssignmentRow = { ...found, valid_to: to }
    segments = segments.map((row) => (row.id === id ? closed : row))
    return { body: closed }
  })

  // Present so a wiring that reaches for them is not answered with a 501; see the header.
  serve('GET', /^\/api\/persons$/, { body: listOf(PERSON_ROWS) })
  serve('GET', /^\/api\/persons\/([^/]+)$/, (_req, match) => {
    const row = PERSON_ROWS.find((candidate) => candidate.id === match[1])
    return row ? { body: row } : { status: 404, body: notFound('person', match[1] ?? '') }
  })
  serve('GET', /^\/api\/patterns$/, { body: listOf(PATTERN_ROWS) })
  serve('GET', /^\/api\/sites$/, { body: listOf([JPMC]) })
}

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[R5.path]}>
        <R05AssignmentTimeline screen={R5} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

// ── reading the page ────────────────────────────────────────────────────────

const callsTo = (method: string, path: RegExp) =>
  calls.filter((call) => call.method === method && path.test(call.path))

/** Everything that is not a read. Used where INV-10 and "nothing moved" need "nothing was sent". */
const mutations = () => calls.filter((call) => call.method !== 'GET')

const idempotencyKeyOf = (call: Recorded) => call.headers.get('Idempotency-Key') ?? undefined

/** A dd/MM/yyyy date anywhere in the string — how a segment bar is recognised at all. */
const DATED = /\d{2}\/\d{2}\/\d{4}/

const datesIn = (text: string) => text.match(/\d{2}\/\d{2}\/\d{4}/g) ?? []

/**
 * The accessible name as this file reads it back: `aria-label` if the bar carries one, else
 * its text, else the `title` the browser falls back to. The bars are LOCATED by a real
 * accessible-name query (`getAllByRole`), so this is only for stating what the name SAYS.
 */
const nameOf = (el: HTMLElement) =>
  (el.getAttribute('aria-label') || (el.textContent ?? '').trim() || el.getAttribute('title') || '')
    .replace(/\s+/g, ' ')
    .trim()

/** Every segment bar on the page: a control whose accessible name states a date. */
const allBars = () => screen.queryAllByRole('button', { name: DATED })

/**
 * The bars belonging to one employee. A bar is his when the NEAREST ancestor that names
 * anybody names only him — which is the row group DS-53 puts his name and site colour on,
 * however the wiring lays it out.
 */
function barsOf(personName: string): HTMLElement[] {
  const others = PEOPLE_NAMES.filter((name) => name !== personName)
  const mine = allBars().filter((bar) => {
    let node: HTMLElement | null = bar.parentElement
    while (node) {
      const text = node.textContent ?? ''
      const named = PEOPLE_NAMES.filter((name) => text.includes(name))
      if (named.length > 0) return named.length === 1 && !others.some((name) => text.includes(name))
      node = node.parentElement
    }
    return false
  })
  if (mine.length === 0) {
    throw new Error(
      `«${personName}» has no dated segment bar on the timeline — R-5 is still drawing ` +
        'packages/seed-data’s ASSIGNMENTS, or its bars do not state the range they cover',
    )
  }
  return mine
}

/**
 * His bar that STARTS on `from` — the handle every drag in this file grabs.
 *
 * Matched on the FIRST date the name states, never on «the name mentions this date
 * somewhere». A closed segment's name carries two dates, and after the split at the 16th
 * the first half reads `01/01/… → 16/06/…` while the second reads `16/06/… → مفتوح`: a
 * contains-match hands back the FIRST half for both, so «the second segment is open» and
 * «it states one date» would be unsatisfiable by any screen, correctly wired or not — the
 * one failure mode a red test must not have. The header fixes the order the name is built
 * in — pattern code, `valid_from`, then `valid_to` or «مفتوح» — so the opening day is the
 * first date in the string and nothing else is.
 */
function barFrom(personName: string, from: string): HTMLElement {
  const found = barsOf(personName).find((bar) => datesIn(nameOf(bar))[0] === displayed(from))
  if (!found) {
    throw new Error(
      `«${personName}» has no segment bar starting ${displayed(from)} — the strip shows ` +
        barsOf(personName).map(nameOf).join(' · '),
    )
  }
  return found
}

/** The value beside a `.micro` label — `KpiCard`'s big number and `Stat`'s value alike. */
function microValue(label: RegExp): string {
  const found = Array.from(document.querySelectorAll<HTMLElement>('.micro')).find((candidate) =>
    label.test(candidate.textContent ?? ''),
  )
  if (!found) throw new Error(`R-5 shows no ${label} figure`)
  return (found.nextElementSibling?.textContent ?? '').trim()
}

/**
 * The input/select of the `<Field>` whose label matches. `Field` renders the label as a
 * SIBLING of its control (`src/ui/Field.tsx`), not around it, so the control is looked for
 * in the label's parent as well.
 */
function labelledControl(label: RegExp, root: HTMLElement = document.body): HTMLElement | undefined {
  const found = Array.from(root.querySelectorAll('label')).find((candidate) =>
    label.test(candidate.textContent ?? ''),
  )
  if (!found) return undefined
  const inner = found.querySelector<HTMLElement>('input, select, textarea')
  if (inner) return inner
  return found.parentElement?.querySelector<HTMLElement>('input, select, textarea') ?? undefined
}

function requiredControl(label: RegExp, why: string): HTMLElement {
  const control = labelledControl(label)
  if (!control) throw new Error(`R-5 has no field labelled ${label} — ${why}`)
  return control
}

function actionButton(name: RegExp, why: string): HTMLElement {
  const [button] = screen.queryAllByRole('button', { name })
  if (!button) throw new Error(`R-5 offers no ${name} control — ${why}`)
  return button
}

/**
 * The panel a control belongs to: the nearest ancestor that also holds its submit button.
 * This is what "inline" means for the refusals below — the message must land where the
 * decision was made, not in a toast that is gone before the user has read which segment is
 * in the way.
 */
function panelAround(control: HTMLElement, submit: HTMLElement): HTMLElement {
  let node: HTMLElement | null = control.parentElement
  while (node && !node.contains(submit)) node = node.parentElement
  if (!node) throw new Error('the field and its own submit control are not in one panel')
  return node
}

const splitButton = () =>
  actionButton(/تقسيم المقطع/, 'gate.md §3.5 drags a boundary and expects two segments')

const splitDateField = () =>
  requiredControl(/تاريخ التقسيم/, 'the split date is what the drag sends to the server')

const closeButton = () =>
  actionButton(/إغلاق المقطع|إنهاء المقطع/, '§4 gives R-5 POST /assignments/{id}/close')

const closeDateField = () =>
  requiredControl(/تاريخ الإغلاق|إغلاق بتاريخ/, 'closing a segment sets valid_to, exclusive')

/** Grab a boundary: open the segment's panel. */
async function openSegment(personName: string, from: string) {
  fireEvent.click(barFrom(personName, from))
  await waitFor(() => splitDateField())
}

/** Wait until the timeline is showing what the server sent. */
async function timelineLoaded() {
  await waitFor(() =>
    expect(
      callsTo('GET', /^\/api\/assignments$/).length,
      'R-5 never asked for GET /api/assignments — it is still reading the ASSIGNMENTS fixture',
  ).toBeGreaterThan(0),
  )
  const firstListCall = callsTo('GET', /^\/api\/assignments$/)[0]
  expect(firstListCall?.query.get('page')).toBe('1')
  expect(firstListCall?.query.get('limit')).toBe('50')
  await waitFor(() => expect(barsOf(FIRAS).length).toBeGreaterThan(0))
}

// ── the timeline is the segments the server sent ────────────────────────────

describe('the timeline is the segments GET /api/assignments returned', () => {
  it('draws one bar per segment on file, and none of the prototype’s', async () => {
    serveSeededState()
    mount()
    await timelineLoaded()

    // Four segments, three employees, and نادر carries two of them. `CONFLICT_DEMO` — the
    // module-level segment the prototype invents so its conflict table has a row — is the
    // clearest thing that must go: it is an overlap on a contract nobody filed it against,
    // and it makes the screen assert a violation of PRD-INV-3 that the database it claims
    // to be reporting on would never have accepted.
    expect(barsOf(FIRAS)).toHaveLength(1)
    expect(barsOf(NADER)).toHaveLength(2)
    expect(barsOf(IYAD)).toHaveLength(1)
    expect(allBars()).toHaveLength(SEEDED_SEGMENTS.length)

    for (const invented of PROTOTYPE_ONLY) {
      expect(
        screen.queryAllByText(new RegExp(invented)),
        `«${invented}» is on screen and the server never sent it — R-5 is reading src/data`,
      ).toHaveLength(0)
    }

    // The pattern a man is on is the whole content of a segment; a bar that shows only a
    // colour cannot be read against the plan R-4 generated.
    expect(nameOf(barFrom(NADER, JAN_1))).toContain('B1')
    expect(nameOf(barFrom(NADER, SEP_1))).toContain('A2')

    // Drawing a roster is a read. Nothing here writes.
    expect(mutations(), 'rendering the timeline sent something to the server').toHaveLength(0)
  })

  it('states the number of segments the SERVER counted, not one it counted itself (INV-9)', async () => {
    serveSeededState()
    mount()
    await timelineLoaded()

    // The prototype's KPI reads `assignments.length` off a module-level array — 31 today,
    // 30 seeded plus its invented conflict — and its «موظفون معروضون» tile counts the rows
    // its own filters left standing. Both numbers describe the browser's copy. The moment
    // the browser counts for itself the count stops being about the filtered SET and starts
    // being about what arrived, which is the gap that hid 42,368 JOD (PRD-INV-9).
    expect(
      microValue(/مقاطع الإسناد/),
      'the segment count is not the one the server put on the envelope',
    ).toBe(String(SEEDED_SEGMENTS.length))

    expect(
      microValue(/موظف/),
      'the employee count is not the number of people in the server’s answer',
    ).toBe(String(PEOPLE_NAMES.length))
  })

  it('asks for the cohort once, unfiltered — never once per employee', async () => {
    serveSeededState()
    mount()
    await timelineLoaded()

    const reads = callsTo('GET', /^\/api\/assignments$/)
    // Three employees on screen. A screen that fetches each man's segments to draw his row
    // is an N+1 against an endpoint that scans per call, and it says nothing the one list
    // did not already carry.
    expect(
      reads.length,
      'R-5 read /assignments more than once to draw one timeline — one read per employee?',
    ).toBeLessThanOrEqual(1)

    // The timeline is the whole cohort in scope, so the cohort read names nobody: `contract`
    // and `person` are how ONE man's strip is refetched, not how the board is built.
    expect(reads[0]?.query.get('contract')).toBeNull()
    expect(reads[0]?.query.get('person')).toBeNull()
  })

  it('renders an open-ended segment as OPEN, not closed at a guess', async () => {
    serveSeededState()
    mount()
    await timelineLoaded()

    // «يضل ماشي عليه لحد ما أجي أغيّره». `valid_to: null` is unbounded above — that is why
    // one open segment blocks every later start — and the prototype's `segRange` turns it
    // into `365`, drawing a bar that stops on 31 December of a hard-coded 2026. A man whose
    // roster is open reads as a man whose roster ends at new year, and the screen offers
    // nothing to tell that apart from a segment that really does end then.
    const open = barFrom(FIRAS, JAN_1)
    expect(nameOf(open), 'the open-ended segment is not saying it is open').toMatch(
      /مفتوح|مستمر|بلا نهاية/,
    )
    expect(
      datesIn(nameOf(open)),
      'the open-ended segment was given a closing date the assignment does not have',
    ).toEqual([displayed(JAN_1)])

    // POSITIVE CONTROL, half one: a screen that stamped «مفتوح» on every bar would pass
    // this case. It is paired with «two segments appear», which such a screen fails.
    expect(nameOf(barFrom(NADER, JAN_1)), 'a segment that IS closed is being shown as open')
      .not.toMatch(/مفتوح|مستمر|بلا نهاية/)
    expect(datesIn(nameOf(barFrom(NADER, JAN_1)))).toEqual([displayed(JAN_1), displayed(APR_1)])
  })

  it('runs the day axis LTR inside the RTL page, with the name column still RTL (PRD §6.0(3))', async () => {
    serveSeededState()
    mount()
    await timelineLoaded()

    // README §5 and §6 list R-5 with R-4 and R-11: **day axis LTR**. January is leftmost and
    // the days ascend rightwards while the page, the sidebar and the name column stay
    // Arabic — a calendar strip that inherits RTL runs time backwards, and every judgement
    // made on it («he moved to A2 after the 16th») is then read off a mirror.
    const bar = barFrom(FIRAS, JAN_1)
    expect(
      bar.closest('[dir="ltr"]'),
      'the segment strip is not LTR-isolated — the day axis is running right to left',
    ).toBeTruthy()

    const nameNode = screen.getAllByText(new RegExp(FIRAS))[0]
    expect(
      nameNode?.closest('[dir="ltr"]'),
      'the employee name column was flipped LTR along with the axis',
    ).toBeNull()
  })

  it('shows the API’s Arabic message when the read is refused, and no fixture behind it', async () => {
    serveSeededState()
    serve('GET', /^\/api\/assignments$/, { status: 403, body: PERMISSION_DENIED })
    mount()

    // `rostering.assignment.read` is denied to an external client rep and to data entry
    // (`api/test/authz/matrix.ts`). The sidebar keeps R-5 out of their menu, but the sidebar
    // is not the security boundary — the API is — and a screen reached by a bookmark must
    // say what the server said. Falling back to `ASSIGNMENTS` here would show one client's
    // roster to somebody the matrix denies it to.
    await waitFor(() =>
      expect(screen.getAllByText(PERMISSION_DENIED.message_ar).length).toBeGreaterThan(0),
    )
    for (const invented of PROTOTYPE_ONLY) {
      expect(
        screen.queryAllByText(new RegExp(invented)),
        'the read was refused and the screen drew the seed timeline anyway',
      ).toHaveLength(0)
    }
  })
})

// ── the drag splits the standing segment (gate.md §3.5, first half) ─────────

describe('dragging a boundary into a standing segment splits it', () => {
  it('sends PUT /api/assignments with the split date and the contract’s own keys', async () => {
    serveSeededState()
    mount()
    await timelineLoaded()

    await openSegment(FIRAS, JAN_1)
    fireEvent.change(splitDateField(), { target: { value: JUN_16 } })
    const patternSelect = requiredControl(
      /نمط المقطع الثاني|النمط الجديد/,
      'the second half of a split is what the man moves ONTO',
    )
    const option = within(patternSelect).getByRole('option', { name: /A2/ }) as HTMLOptionElement
    fireEvent.change(patternSelect, { target: { value: option.value } })
    fireEvent.click(splitButton())

    const [put] = await waitFor(() => {
      const requests = callsTo('PUT', /^\/api\/assignments$/)
      if (requests.length === 0) throw new Error('the split sent nothing to the server')
      return requests
    })

    // PD-77: the Zod contract wins over spec §4's prose table. `putAssignmentSchema` names
    // `employment_contract_id` and `roster_pattern_id`; `contract_id` and `pattern_id`
    // appear in no schema and would be stripped on the way in, leaving the API to file the
    // segment against `undefined` — or, once the schema rejects the body, a 422 the user
    // cannot act on.
    expect(put?.body?.['employment_contract_id']).toBe(CONTRACT_FIRAS)
    expect(put?.body?.['roster_pattern_id']).toBe(PATTERN_A2)
    expect(put?.body?.['contract_id'], 'the PUT used spec §4’s prose name, not the schema’s')
      .toBeUndefined()
    expect(put?.body?.['pattern_id'], 'the PUT used spec §4’s prose name, not the schema’s')
      .toBeUndefined()

    expect(put?.body?.['valid_from'], 'the split date is not what the drag landed on').toBe(JUN_16)

    // The second half of a split of an OPEN segment is open too. `valid_to` defaults to null
    // and closing is a separate, deliberate act — a form that fills an end date because a
    // date input looked empty gives the man a roster that stops on a day nobody chose.
    expect(
      put?.body?.['valid_to'] ?? null,
      'the split invented an end date for the new segment',
    ).toBeNull()

    // Migration 0200's trigger compares `department_id IS DISTINCT FROM` the contract's, so
    // omitting it — which `putAssignmentSchema` turns into an explicit null — is refused
    // exactly like naming the wrong one. The department the segment is filed against is the
    // standing segment's, not a blank.
    expect(
      put?.body?.['department_id'],
      'the split dropped the department the contract belongs to',
    ).toBe(DEPT_MINING)

    // Two deliberate drags are two intentions; one drag on a slow connection is not two
    // segments to reconcile afterwards (CONVENTIONS §4).
    expect(idempotencyKeyOf(put!), 'the split went out without an Idempotency-Key').toBeTruthy()

    // And no reason was typed anywhere above — `putAssignmentSchema` does not ask for one
    // (see the header), so the drag must not be gated behind a field the API defaults.
    expect(put?.body?.['reason'] ?? null).toBeNull()
  })

  it('shows TWO segments: the first closed at the split date exclusive, the second open', async () => {
    serveSeededState()
    mount()
    await timelineLoaded()

    await openSegment(FIRAS, JAN_1)
    fireEvent.change(splitDateField(), { target: { value: JUN_16 } })
    fireEvent.click(splitButton())

    // gate.md §3 check 5, first half, verbatim: *drag a segment boundary to the 16th on one
    // employee; two segments appear*. Both halves come back in one answer
    // (`PutAssignmentResult.segments`) for exactly this reason: a caller told only about the
    // new one leaves the old bar at its old length and draws an overlap the database has
    // just refused to hold.
    await waitFor(() => expect(barsOf(FIRAS)).toHaveLength(2))

    // Half-open `[from, to)`: the standing segment's `valid_to` BECOMES the split date, so
    // the 16th belongs to the SECOND segment and the first one's last covered day is the
    // 15th. A screen that renders the closing bound as "to and including" shows two segments
    // live on the 16th — the state `pattern_assignment_no_overlap` exists to make impossible
    // — and, worse, it is the same one-day error that loses the transition day's outgoing
    // hours (PRD §5.2.2 v1.1).
    const first = barFrom(FIRAS, JAN_1)
    expect(datesIn(nameOf(first)), 'the standing segment was not closed at the split date').toEqual([
      displayed(JAN_1),
      displayed(JUN_16),
    ])

    // POSITIVE CONTROL, half two: this is where a screen that says «مفتوح» on every bar
    // fails, and where one that never says it fails the case above.
    expect(nameOf(first), 'the closed half is still being shown as open-ended').not.toMatch(
      /مفتوح|مستمر|بلا نهاية/,
    )
    const second = barFrom(FIRAS, JUN_16)
    expect(nameOf(second), 'the new segment is not open-ended').toMatch(/مفتوح|مستمر|بلا نهاية/)
    expect(datesIn(nameOf(second))).toEqual([displayed(JUN_16)])
  })

  it('re-reads the timeline from the server instead of splicing the answer into the strip', async () => {
    serveSeededState()
    mount()
    await timelineLoaded()
    const readsBefore = callsTo('GET', /^\/api\/assignments$/).length

    await openSegment(FIRAS, JAN_1)
    fireEvent.change(splitDateField(), { target: { value: JUN_16 } })
    fireEvent.click(splitButton())

    // The server is the source of truth for a roster: a flip, another supervisor, or a
    // month-boundary re-assignment may have changed the same contract between the read and
    // the write. So the mutation invalidates the list rather than pushing its own response
    // into local state — the prototype's `setAssignments(next)` with a `SPLIT-<date>` id is
    // precisely the shape that drifts, and it drifts silently.
    await waitFor(() =>
      expect(
        callsTo('GET', /^\/api\/assignments$/).length,
        'the timeline was not re-read after the split',
      ).toBeGreaterThan(readsBefore),
    )

    // A re-read that narrows narrows to the contract just written — never to somebody else.
    const scoped = callsTo('GET', /^\/api\/assignments$/).filter(
      (call) => call.query.get('contract') !== null,
    )
    expect(scoped.every((call) => call.query.get('contract') === CONTRACT_FIRAS)).toBe(true)
  })
})

// ── PRD-INV-3: the database refuses, and nothing on screen moves ────────────

describe('an overlap is refused by the server and nothing moves', () => {
  it('sends a boundary dropped on the segment’s own first day, and renders the 409 inline (Q-P2-1, PD-90)', async () => {
    serveSeededState()
    mount()
    await timelineLoaded()

    await openSegment(FIRAS, JAN_1)
    fireEvent.change(splitDateField(), { target: { value: JAN_1 } })
    fireEvent.click(splitButton())

    // The write must GO. `PRD-INV-3` is enforced by an `EXCLUDE` and answered by the API —
    // never pre-checked in TypeScript, and that reasoning does not stop at the network
    // boundary. The prototype's `canSplit` disables the control for this exact date, which
    // turns a documented refusal into a dead button: the user drags, nothing happens, and
    // no sentence anywhere says why. (See the header: the owner may yet prefer
    // replace-in-place here, which would change what the server answers — not whether the
    // screen is allowed to ask.)
    const [put] = await waitFor(() => {
      const requests = callsTo('PUT', /^\/api\/assignments$/)
      if (requests.length === 0) {
        throw new Error(
          'the split was never sent — the screen decided for itself that the date was illegal',
        )
      }
      return requests
    })
    expect(put?.body?.['valid_from']).toBe(JAN_1)

    const refusal = overlapEnvelope(CONTRACT_FIRAS, FIRAS_OPEN)
    await waitFor(() =>
      expect(
        screen.getAllByText(refusal.message_ar).length,
        'the 409 came back and the user was not told what it said',
      ).toBeGreaterThan(0),
    )

    // Inline, beside the boundary that was dragged — `AssignmentOverlapDetails` carries the
    // conflicting segment for this one purpose (`assignment.ts`: "because R-5 shows it
    // inline beside the bar the user just dragged"). A toast is gone before the reader has
    // finished the sentence, and the fix is another date.
    const panel = panelAround(splitDateField(), splitButton())
    const shown = (panel.textContent ?? '').replace(/\s+/g, ' ')
    expect(shown, 'the refusal is on the page but not in the panel the drag happened in').toContain(
      refusal.message_ar,
    )
    expect(shown, 'the refusal does not name the segment that is standing there').toMatch(
      new RegExp(`A1|${SEG_FIRAS}`),
    )
  })

  it('leaves the strip exactly as it was — before the answer and after it', async () => {
    serveSeededState()
    mount()
    await timelineLoaded()

    const before = allBars().map(nameOf)
    await openSegment(FIRAS, JAN_1)
    fireEvent.change(splitDateField(), { target: { value: JAN_1 } })
    fireEvent.click(splitButton())

    // gate.md §3.5, second half: *nothing moved*. Asserted twice, because there are two
    // ways to fail it. This one catches the optimistic redraw: the fetch has not resolved
    // yet, so a screen that splits its own state on click has already drawn a second bar
    // here — and will have to un-draw it when the 409 lands, which is the flicker a
    // supervisor reads as "it worked, then it didn't".
    expect(
      allBars().map(nameOf),
      'the strip was redrawn before the server had answered — an optimistic split',
    ).toEqual(before)

    await waitFor(() =>
      expect(
        screen.getAllByText(overlapEnvelope(CONTRACT_FIRAS, FIRAS_OPEN).message_ar).length,
      ).toBeGreaterThan(0),
    )

    // And this one catches the rollback that never happened.
    expect(allBars().map(nameOf), 'the timeline moved even though the write was refused').toEqual(
      before,
    )
    expect(barsOf(FIRAS)).toHaveLength(1)
    expect(microValue(/مقاطع الإسناد/)).toBe(String(SEEDED_SEGMENTS.length))

    // One refusal, one attempt. A screen that retries a 409 is asking the same question
    // again and will get the same answer, having written an extra audit trail for it.
    expect(callsTo('PUT', /^\/api\/assignments$/)).toHaveLength(1)
  })

  it('names the OTHER segment when a boundary is dragged across it', async () => {
    serveSeededState()
    mount()
    await timelineLoaded()

    const before = allBars().map(nameOf)
    // نادر's first segment ends on 1 April and his second opens on 1 September. Dragging the
    // first one's end into October runs it through the second: `close()` sets `valid_to`
    // and the `EXCLUDE` refuses the range, excluding the row from its own conflict
    // (`withAssignmentWrite`'s `excludeId`).
    await openSegment(NADER, JAN_1)
    fireEvent.change(closeDateField(), { target: { value: OCT_1 } })
    fireEvent.click(closeButton())

    const refusal = overlapEnvelope(CONTRACT_NADER, NADER_LATE)
    await waitFor(() =>
      expect(screen.getAllByText(refusal.message_ar).length).toBeGreaterThan(0),
    )

    // POSITIVE CONTROL, the second pair: the segment in the way here is `A2`, and in the
    // case above it was `A1`. A screen with one canned overlap sentence names neither, and a
    // screen that echoes the segment the user just dragged names `B1` — which is exactly the
    // answer that sends somebody looking in the wrong place.
    const panel = panelAround(closeDateField(), closeButton())
    const shown = (panel.textContent ?? '').replace(/\s+/g, ' ')
    expect(shown, 'the refusal does not name the conflicting segment').toMatch(
      new RegExp(`A2|${SEG_NADER_LATE}`),
    )
    expect(shown).toContain(refusal.message_ar)

    expect(allBars().map(nameOf), 'a refused close moved the timeline anyway').toEqual(before)
  })
})

// ── closing sets a date; it never deletes (INV-10) ─────────────────────────

describe('a segment is closed, never deleted', () => {
  it('closes through POST /assignments/{id}/close and keeps the segment on the strip', async () => {
    serveSeededState()
    mount()
    await timelineLoaded()

    await openSegment(NADER, SEP_1)
    fireEvent.change(closeDateField(), { target: { value: NOV_1 } })
    fireEvent.click(closeButton())

    const [close] = await waitFor(() => {
      const posts = callsTo('POST', /\/close$/)
      if (posts.length === 0) throw new Error('the close control sent nothing')
      return posts
    })
    expect(close?.path).toBe(`/api/assignments/${SEG_NADER_LATE}/close`)
    // Exclusive, like every other bound in this system: the last covered day is 31 October.
    expect(close?.body?.['valid_to']).toBe(NOV_1)
    expect(idempotencyKeyOf(close!)).toBeTruthy()

    // INV-10: nothing in this system is deleted. `close()` sets `valid_to` and the row
    // stays, because last month's المطلوب was computed from it and must stay explicable —
    // «the roster he was on in September» has to keep resolving after somebody moves him.
    expect(
      calls.filter((call) => call.method === 'DELETE'),
      'R-5 sent a DELETE — a segment is closed, never removed (INV-10)',
    ).toHaveLength(0)

    await waitFor(() =>
      expect(
        datesIn(nameOf(barFrom(NADER, SEP_1))),
        'the closed segment left the timeline instead of gaining an end date',
      ).toEqual([displayed(SEP_1), displayed(NOV_1)]),
    )
    expect(barsOf(NADER)).toHaveLength(2)
  })
})

// ── the department a segment is filed against ──────────────────────────────

describe('a segment filed against the wrong department is refused', () => {
  it('renders the 422 the trigger raises and keeps the timeline', async () => {
    serveSeededState()
    serve('PUT', /^\/api\/assignments$/, { status: 422, body: DEPARTMENT_MISMATCH })
    mount()
    await timelineLoaded()

    const before = allBars().map(nameOf)
    await openSegment(IYAD, JAN_1)
    fireEvent.change(splitDateField(), { target: { value: JUN_16 } })
    fireEvent.click(splitButton())

    // Third meeting §3.1: one contract, one department, one roster. The check is migration
    // 0200's trigger, not a second TypeScript copy of it that could drift — and a segment
    // filed against a department its contract does not belong to is «a roster nobody will
    // ever look for in the right place». What the screen owes the user is the sentence, not
    // a silent no-op.
    await waitFor(() =>
      expect(
        screen.getAllByText(DEPARTMENT_MISMATCH.message_ar).length,
        'the 422 came back and the panel showed nothing',
      ).toBeGreaterThan(0),
    )

    expect(allBars().map(nameOf), 'a refused split moved the timeline anyway').toEqual(before)
    expect(callsTo('PUT', /^\/api\/assignments$/)).toHaveLength(1)
  })
})
