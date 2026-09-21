import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  BillingTreatment,
  ClientRow,
  CommercialContractRow,
  HolidayCalendarRow,
  HolidayRow,
} from '@tajwal/contracts'
import A08Holidays from '../../src/pages/admin/A08Holidays'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'

/**
 * A-8 «تقويم العطل الرسمية» against the real API (phase-2 spec §1.4, §2.6, §4 and §5;
 * `BR-22`, `FR-FRI-11`, case `B7`).
 *
 * The screen is four ideas, and every assertion below belongs to one of them.
 *
 *   **A holiday is DATA, not a rule** (`BR-22`). It is a row in a year's calendar, entered
 *   by a human and changed by a human — not a formula, not a site profile, not a flag on a
 *   contract.
 *
 *   **ONE ROW PER DAY.** A six-day Eid block is SIX rows sharing a `block_id`, each
 *   carrying its own `day_index` and the block's `length_days` (migration 0200's
 *   `holiday_block_shape`, and the comment on the table). `UNIQUE (calendar_id, date)` is
 *   what stops two blocks overlapping, and a single row carrying a length would have to be
 *   expanded by every reader that touched it — which is exactly what the prototype does
 *   today, in `expandDates()`, at the top of the page.
 *
 *   **Two levels, one calendar** (`FR-FRI-11`). The internal payroll effect is BINDING:
 *   a work day on a calendar holiday becomes `public_holiday` for every live pattern in the
 *   legal entity, whatever any client thinks of the day. The per-client BILLING recognition
 *   is a contract option — case `B7` is Golden treating the Eid block as plain rest while
 *   Maint marks it, TWO CONVENTIONS ON ONE CALENDAR, not two calendars. So the cell A-8
 *   edits carries two values, `recognised` AND `billing_treatment`, and neither of them
 *   touches the payroll face.
 *
 *   **A gap is REPORTED, never filled.** A contract with no `client_holiday_recognition`
 *   row for a holiday resolves through the `billing_recognition` rule kind's DD-8 default
 *   — and DD-8 is still OPEN with customer commercial (`DECISIONS.md`). `PgHolidayService`
 *   answers `GET /holidays` with a `warnings[]` entry per silent (holiday × contract) pair
 *   and writes nothing. A screen that renders that cell as an ordinary unticked box has
 *   turned an open question into an answer, silently, in the direction that happens to be
 *   cheaper to display.
 *
 * And the flag on top of all four: the 2026 calendar ships `unconfirmed` — «أنا ما حدّدت
 * العطل بالسنة» (third meeting §9) — on the CALENDAR and on the DAY. A calendar presented
 * as settled is one nobody will ever ask the customer about, and this one is the input to
 * `pattern_day.day_kind`, to المطلوب, and to every client's invoice.
 *
 * This file automates the A-8 half of gate.md §3 check 10 — *«toggle a client's recognition
 * of one holiday; R-7 for that client's employee on the billing face changes; the payroll
 * face does not»*. The half that lives here is: the toggle reaches
 * `PUT /holidays/{id}/recognition` as ONE contract's answer on ONE holiday, carrying its
 * billing treatment, and A-8 sends nothing else anywhere. R-7's half is R-7's file.
 *
 * The screen is approved UI (PD-6): it is wired in place, never rewritten. Today it reads
 * `HOLIDAYS_2026` and `CLIENTS` from `src/data`, keeps the whole recognition matrix in a
 * `useState<Record<string, boolean>>` seeded from `h.recognisedBy`, offers a column-header
 * button that ticks or unticks every holiday for a client at once, and shows `year === 2026
 * ? HOLIDAYS_2026 : []`. Nothing it renders has been anywhere near a server, and nothing
 * anybody clicks on it survives the page. Every assertion below fails against that, and
 * that is the point.
 *
 * Written red for the wiring lane; made green by `app/src/api/rostering.ts` +
 * `A08Holidays.tsx`.
 *
 * ## The choices a01.spec.tsx states once, and how they land here
 *
 *   `fetch` is stubbed with `vi.stubGlobal`, not msw — msw is not installed and the
 *   twenty-odd page specs already share this pattern. Each reply is built INSIDE the mock so
 *   every call gets a fresh `Response`: a body stream can be consumed once, and this screen
 *   reads the same holiday list from two cards.
 *
 *   No `app/src/api/rostering.ts` is imported. It does not exist yet — the wiring lane
 *   creates it — and importing it would break `pnpm typecheck`, which is part of the gate.
 *   The PAGE is imported and `fetch` is stubbed underneath it.
 *
 *   Every payload is the shape the server really sends. `HolidayRow` and
 *   `HolidayCalendarRow` come from `@tajwal/contracts` rather than being retyped, so
 *   `affected_pattern_count`, `unconfirmed`, `archived_at` and the `recognitions[]` array
 *   are the fields `holiday.service.ts` actually selects. Both holiday endpoints answer in
 *   the `{rows, total_row_count, totals}` envelope (CONVENTIONS §4, INV-9) — and
 *   `GET /holidays` carries a FOURTH key, `warnings`, which `HolidayController.list`
 *   declares as `ListResponse<HolidayRow> & { warnings: unknown[] }`. Three phase-2 specs
 *   read a projection body flat and it cost a day (PD-94); this one unwraps `rows`.
 *
 *   No case asks for a REASON on any of A-8's writes. `rostering.holiday.write`,
 *   `rostering.holiday.read` and `rostering.holiday.set_recognition` are all absent from
 *   `SENSITIVE_PERMISSIONS` (`api/test/authz/matrix.ts`), `HolidayService.archive()` takes
 *   no reason, and neither `createHolidaySchema` nor `putHolidayRecognitionSchema` has a
 *   reason field — a prompt here would build a control the Zod schema strips.
 *
 *   The dates are NOT computed from the clock, and that is the one place this file departs
 *   from a01. A holiday calendar is a statement about a NAMED year: 2026 is the corpus's
 *   year, `2026-05-25…30` is the six-day block marked `PH` in every May workbook, and a
 *   fixture that slid with the wall calendar would stop describing the corpus. What IS
 *   derived rather than written down is the year with no calendar yet (§«a new year»
 *   below): it is `max(year of the calendars the server sent) + 1`, so the case keeps
 *   meaning "a year A-8 has never seen" however many calendars are seeded later.
 *
 *   Money and hours do not arise on this screen — there is no amount and no duration in
 *   `HolidayRow`. The one number that comes off the server is `affected_pattern_count`, an
 *   integer, and it renders through `<Num kind="int">` like every other number (DS-11).
 *
 * ## New surface this file NAMES (the prototype has none of it, so these names are part of
 * the specification the wiring lane builds to)
 *
 *   «تقويم غير مؤكد» — the calendar-level `unconfirmed` badge, beside the year control.
 *   «غير مؤكدة» — the per-day `unconfirmed` badge, in the holiday row.
 *   «اليوم ٣ من ٦» rendered with Latin digits (`اليوم 3 من 6`) — `day_index` of
 *   `length_days`, on every row of a block.
 *   «مؤرشفة» — an archived holiday, still listed (INV-10) and no longer counted.
 *   «أنماط متأثرة» — the `affected_pattern_count` column.
 *   «غير محدد» — a recognition cell with no row behind it, beside the DD-8 note; that note
 *   names `DD-8` and says which way it resolves («معترف»), because an operator cannot chase
 *   an answer whose consequence is invisible.
 *   The three `billing_treatment` labels: `as_worked` → «تحتسب كيوم عمل», `as_holiday` →
 *   «تحتسب كعطلة», `not_billed` → «لا تفوتر». They are a `Record<BillingTreatment, string>`
 *   below, so adding a fourth treatment to the contracts stops compiling here.
 *   «أرشفة» archives a holiday, «عطلة جديدة» creates one, «تقويم سنة جديدة» creates a
 *   calendar; inside the new-holiday form, «التاريخ», «الاسم» and «عدد الأيام».
 *   And the matrix says, in words, that the internal payroll effect is «ملزم» for every
 *   client and that this column is «الفوترة» — because the cell beside that sentence looks
 *   exactly like a switch that would change the payroll face too.
 *
 * ## The two controls this file is built around (anti-tautology)
 *
 *   **The count.** `holiday_count` on the calendar excludes archived rows; `GET /holidays`
 *   does not exclude them (see the contradictions note below). The fixture returns EIGHT
 *   rows for 2026 while the calendar says SEVEN, so a screen that counts the rows it was
 *   handed says 8 and fails, and one that reads the server's number says 7 and passes —
 *   then the archive case moves it to 6 and a hard-coded 7 fails in turn.
 *
 *   **The silence.** Golden ANSWERED «no» on every holiday and the third contract answered
 *   nothing at all. Both look unticked. The first must NOT be marked «غير محدد» and the
 *   second must be — a screen that marks every unticked cell, or none, gets exactly one of
 *   the two pairs wrong and is caught by the count of undetermined cells being 7 rather
 *   than 0 or 14.
 *
 *   Every describe also holds at least one assertion that fails if the page renders
 *   nothing: the six block rows, the matrix columns, and the KPI values are all asserted
 *   present before anything is asserted absent.
 *
 * ## What this file found WRONG in the landed code, asserted around rather than over
 *
 *   `PgHolidayService.list()` has no `archived_at IS NULL` filter and no `archived` query
 *   parameter, while `calendars()`'s `holiday_count` DOES exclude archived rows. So an
 *   archived holiday comes back in `rows` and is missing from the count. This file takes
 *   that as the specification — the row is LISTED and marked «مؤرشفة» (INV-10: the fact
 *   that somebody once thought this was a holiday survives) and the count is the server's —
 *   rather than pretending the endpoint filters.
 *
 *   The warning shape is declared inside `holiday.service.ts` and exported from nowhere;
 *   `HolidayController.list` widens it to `warnings: unknown[]`. The app cannot type it
 *   from `@tajwal/contracts`, so — like `b7-ph-marking-conventions.spec.ts` — this file
 *   declares the shape itself, below, with the service's own field names.
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const A8 = screenDef('A-8')

// ── the calendar the corpus actually shows ──────────────────────────────────

const YEAR = 2026
const CONFIRMED_YEAR = 2027
const EMPTY_YEAR = 2028

/**
 * ONE contiguous six-day block, 2026-05-25 → 2026-05-30, marked `PH` in every PH-marking
 * pattern of every May workbook (`DECISIONS.md`, «corpus findings that correct gate.md»;
 * the `holiday` table's own comment). gate.md §2 says «Eid al-Adha 2026-05-27 block of 4»
 * and `HOLIDAYS_2026` covers five of the six — 2026-05-26 has no entry at all — and
 * neither can produce `FR-FRI-7`'s 48 h Eid lump, which is six eight-hour days.
 */
const EID_BLOCK = [
  '2026-05-25',
  '2026-05-26',
  '2026-05-27',
  '2026-05-28',
  '2026-05-29',
  '2026-05-30',
] as const

/** The one rest day inside the block (PD-66) — a Friday, and the reason day 5 differs. */
const REST_FRIDAY = '2026-05-29'

/** The corpus writes the literal `PH` and never a name, so the six rows carry a generic one. */
const BLOCK_NAME = 'عطلة رسمية'
const BLOCK_ID = 'BLOCK-2026-05-25'

const KING_BIRTHDAY_DATE = '2026-01-30'
const KING_BIRTHDAY_NAME = 'عيد ميلاد جلالة الملك'

/** Entered from a guess while the calendar was unconfirmed, then archived when it moved. */
const ESTIMATED_FITR_DATE = '2026-03-18'
const ESTIMATED_FITR_NAME = 'عيد الفطر (تاريخ مقدر)'

/** The corrected block the create case enters — four days, none of them already taken. */
const CORRECTED_FITR = ['2026-03-20', '2026-03-21', '2026-03-22', '2026-03-23'] as const
const CORRECTED_FITR_NAME = 'عيد الفطر'

const CAL_2026_ID = '01JCALENDAR000000000002026'
const CAL_2027_ID = '01JCALENDAR000000000002027'
const CAL_2028_ID = '01JCALENDAR000000000002028'

const HOL_KING_ID = '01JHOLIDAY00000000000KING'
const HOL_FITR_ID = '01JHOLIDAY00000000000FITR'
const holidayIdOf = (date: string) => `01JHOLIDAY000000${date.replace(/-/g, '')}`

/**
 * dd/MM/yyyy — what `fmtDate` renders. Written out here rather than imported from
 * `src/lib/format` so the expectation is stated independently of the formatter it checks; a
 * spec that formats its expectation with the code under test agrees with itself no matter
 * what either of them does.
 */
const displayed = (isoDate: string) => {
  const [year, month, day] = isoDate.split('-')
  return `${day}/${month}/${year}`
}

// ── the three clients of case B7 ────────────────────────────────────────────
//
// Maint marks the Eid block; Golden treats it as plain rest; the third never answered at
// all. One commercial contract each, because `client_holiday_recognition` is keyed on the
// CONTRACT — a client with two live contract versions owes two answers, which is why the
// matrix is contracts × holidays and not clients × holidays (spec §5's A-8 row).
//
// The fixture differs from `packages/seed-data`'s `CLIENTS` in both directions, the way
// a01's does: it ADDS «شركة الصيانة الصناعية — مِينت» and «شركة البوتاس العربية», which the
// prototype has never heard of, and DROPS «AMCO للفنادق والمنتجعات» and «العطارات للطاقة»,
// which it has. A matrix still reading `CLIENTS` cannot satisfy both.

const MAINT_ID = '01JCLIENT000000000000MAINT'
const GOLDEN_ID = '01JCLIENT00000000000GOLDEN'
const SILENT_ID = '01JCLIENT00000000000SILENT'

const MAINT_CONTRACT_ID = '01JCONTRACT0000000MAINT001'
const GOLDEN_CONTRACT_ID = '01JCONTRACT000000GOLDEN001'
const SILENT_CONTRACT_ID = '01JCONTRACT000000SILENT001'

const MAINT_CODE = 'CNT-2026-311'
const GOLDEN_CODE = 'CNT-2026-312'
const SILENT_CODE = 'CNT-2026-313'

const MAINT_NAME = 'شركة الصيانة الصناعية — مِينت'
const GOLDEN_NAME = 'المثلث الذهبي للخدمات اللوجستية'
const SILENT_NAME = 'شركة البوتاس العربية'

/**
 * In `CLIENTS` and not in the server's answer — the fallback detector for the matrix.
 *
 * Written as what A-8 actually PAINTS for a client, not as the client's Arabic name: the
 * matrix column header renders `c.id` with `c.nameEn` under it and the rate tiles render
 * the same pair, while `c.name` appears only inside a `title=` attribute — which
 * `queryAllByText` does not read. A detector spelled «AMCO للفنادق والمنتجعات» finds
 * nothing on the prototype either, and a check that passes against the exact screen it
 * exists to catch is not a check. `CL-06`/`CL-07` and their English names are on screen
 * today and collide with nothing this fixture sends (its clients are `CL-21`…`CL-23`).
 */
const PROTOTYPE_ONLY_CLIENTS = ['CL-06', 'AMCO Hotels', 'CL-07', 'Attarat Power']

/** In `HOLIDAYS_2026` and not in this calendar — the fallback detector for the list. */
const PROTOTYPE_ONLY_HOLIDAYS = ['الإسراء والمعراج', 'المولد النبوي', 'عيد الميلاد المجيد']

const MAINT: ClientRow = {
  id: MAINT_ID,
  legal_entity_id: 'TAJWAL',
  code: 'CL-21',
  name_ar: MAINT_NAME,
  name_en: 'Maint Industrial',
  tags: [],
  status: 'active',
  archived_at: null,
  created_by: 'seed',
  created_at: '2026-01-04T07:00:00.000Z',
}

const GOLDEN: ClientRow = { ...MAINT, id: GOLDEN_ID, code: 'CL-22', name_ar: GOLDEN_NAME, name_en: 'Golden Triangle' }
const SILENT: ClientRow = { ...MAINT, id: SILENT_ID, code: 'CL-23', name_ar: SILENT_NAME, name_en: 'Arab Potash' }

const CLIENT_ROWS = [MAINT, GOLDEN, SILENT]

const MAINT_CONTRACT: CommercialContractRow = {
  id: MAINT_CONTRACT_ID,
  legal_entity_id: 'TAJWAL',
  client_id: MAINT_ID,
  code: MAINT_CODE,
  valid_from: '2026-01-01',
  valid_to: null,
  price_list_id: null,
  invoice_template_id: null,
  // Phase 2 does NOT fill this: the recognition model is one row per (contract, holiday) in
  // `client_holiday_recognition`, not a policy id on the contract. The column's comment in
  // `contracts/org.ts` says «written by phase 2» and nothing in this phase writes it.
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

const GOLDEN_CONTRACT: CommercialContractRow = {
  ...MAINT_CONTRACT,
  id: GOLDEN_CONTRACT_ID,
  client_id: GOLDEN_ID,
  code: GOLDEN_CODE,
}

const SILENT_CONTRACT: CommercialContractRow = {
  ...MAINT_CONTRACT,
  id: SILENT_CONTRACT_ID,
  client_id: SILENT_ID,
  code: SILENT_CODE,
}

const CONTRACT_ROWS = [MAINT_CONTRACT, GOLDEN_CONTRACT, SILENT_CONTRACT]

const CONTRACTS_BY_CLIENT: Record<string, CommercialContractRow[]> = {
  [MAINT_ID]: [MAINT_CONTRACT],
  [GOLDEN_ID]: [GOLDEN_CONTRACT],
  [SILENT_ID]: [SILENT_CONTRACT],
}

/**
 * The Arabic each `billing_treatment` is shown as. A `Record<BillingTreatment, string>` on
 * purpose: `BILLING_TREATMENTS` is a closed set in the contracts and the DB CHECKs it, so a
 * fourth treatment added there stops this file compiling instead of silently going
 * unlabelled on screen.
 */
const TREATMENT_LABELS: Record<BillingTreatment, string> = {
  as_worked: 'تحتسب كيوم عمل',
  as_holiday: 'تحتسب كعطلة',
  not_billed: 'لا تفوتر',
}

/** Case B7 on one row: Maint marks the day, Golden does not, and the third says nothing. */
const B7_RECOGNITIONS: HolidayRow['recognitions'] = [
  { commercial_contract_id: GOLDEN_CONTRACT_ID, recognised: false, billing_treatment: 'as_worked' },
  { commercial_contract_id: MAINT_CONTRACT_ID, recognised: true, billing_treatment: 'as_holiday' },
]

/** All three answered — used by 2027, so that year carries no warnings at all. */
const FULLY_ANSWERED: HolidayRow['recognitions'] = [
  ...B7_RECOGNITIONS,
  { commercial_contract_id: SILENT_CONTRACT_ID, recognised: true, billing_treatment: 'as_holiday' },
]

const holidayRow = (
  over: Partial<HolidayRow> & { id: string; date: string; name_ar: string },
): HolidayRow => ({
  calendar_id: CAL_2026_ID,
  block_id: null,
  length_days: 1,
  day_index: 1,
  unconfirmed: false,
  // The LIVE count of patterns carrying a `public_holiday` day on this date, recomputed on
  // every read (`calendar-support.ts#affectedPatternCountOn`) — never stored.
  affected_pattern_count: 4,
  recognitions: B7_RECOGNITIONS,
  created_by: 'seed',
  created_at: '2026-01-02T06:00:00.000Z',
  archived_at: null,
  ...over,
})

const KING_BIRTHDAY = holidayRow({
  id: HOL_KING_ID,
  date: KING_BIRTHDAY_DATE,
  name_ar: KING_BIRTHDAY_NAME,
  // The one day of 2026 the customer HAS confirmed. Everything else in this calendar is a
  // guess, and the difference has to be visible per DAY, not only per year.
  unconfirmed: false,
})

const ESTIMATED_FITR = holidayRow({
  id: HOL_FITR_ID,
  date: ESTIMATED_FITR_DATE,
  name_ar: ESTIMATED_FITR_NAME,
  unconfirmed: true,
  archived_at: '2026-02-11T08:30:00.000Z',
  affected_pattern_count: 0,
  recognitions: [],
})

const EID_BLOCK_ROWS: HolidayRow[] = EID_BLOCK.map((date, index) =>
  holidayRow({
    id: holidayIdOf(date),
    date,
    name_ar: BLOCK_NAME,
    block_id: BLOCK_ID,
    length_days: EID_BLOCK.length,
    day_index: index + 1,
    unconfirmed: true,
    // PD-66: a holiday converts a WORK day only. The Friday inside the block is a rest day
    // in the eight-hour `M` patterns and stays `rest`, so only the sixteen-hour guard
    // pattern — which works Fridays — carries a `public_holiday` on it.
    affected_pattern_count: date === REST_FRIDAY ? 1 : 4,
  }),
)

const HOLIDAYS_2027: HolidayRow[] = [
  holidayRow({
    id: holidayIdOf('2027-01-01'),
    calendar_id: CAL_2027_ID,
    date: '2027-01-01',
    name_ar: 'رأس السنة الميلادية',
    recognitions: FULLY_ANSWERED,
  }),
  holidayRow({
    id: holidayIdOf('2027-05-25'),
    calendar_id: CAL_2027_ID,
    date: '2027-05-25',
    name_ar: 'عيد الاستقلال',
    recognitions: FULLY_ANSWERED,
  }),
]

const SEEDED_HOLIDAYS: HolidayRow[] = [KING_BIRTHDAY, ESTIMATED_FITR, ...EID_BLOCK_ROWS, ...HOLIDAYS_2027]

/** Live rows of 2026 — the archived one is listed and not counted. */
const LIVE_2026 = [KING_BIRTHDAY_DATE, ...EID_BLOCK]

const SEEDED_CALENDARS: HolidayCalendarRow[] = [
  {
    id: CAL_2026_ID,
    legal_entity_id: 'TAJWAL',
    year: YEAR,
    // «أنا ما حدّدت العطل بالسنة» (third meeting §9). `HOLIDAYS_2026` stands in and the seed
    // tags the whole calendar (spec §6, gate.md §2's `seed-idempotent` row).
    unconfirmed: true,
    // Seven live rows out of the eight `GET /holidays` returns — the archived one is not one
    // of the year's holidays and the server has already excluded it.
    holiday_count: 7,
    created_by: 'seed',
    created_at: '2026-01-02T06:00:00.000Z',
  },
  {
    id: CAL_2027_ID,
    legal_entity_id: 'TAJWAL',
    year: CONFIRMED_YEAR,
    unconfirmed: false,
    holiday_count: 2,
    created_by: 'seed',
    created_at: '2026-08-30T06:00:00.000Z',
  },
  {
    id: CAL_2028_ID,
    legal_entity_id: 'TAJWAL',
    year: EMPTY_YEAR,
    unconfirmed: true,
    holiday_count: 0,
    created_by: 'seed',
    created_at: '2026-09-01T06:00:00.000Z',
  },
]

/** The year A-8 has never seen — derived, so it keeps meaning that as calendars are added. */
const NEW_YEAR = Math.max(...SEEDED_CALENDARS.map((calendar) => calendar.year)) + 1

// ── the envelopes ───────────────────────────────────────────────────────────

/** The list envelope every list endpoint returns (CONVENTIONS §4, `ListResponse`). */
const listOf = <T,>(rows: readonly T[]) => ({
  rows,
  // Neither holiday endpoint is paged (`PgHolidayService` takes the length of what it
  // selected), so this fixture cannot make `total_row_count` differ from `rows.length`
  // without inventing an API. What INV-9 still buys on this screen is asserted instead
  // through the CALENDAR's `holiday_count`, which the server computes over a different set
  // than the one it hands the browser — see the count case.
  total_row_count: rows.length,
  totals: {},
})

/**
 * One warning per (holiday, commercial contract) with NO `client_holiday_recognition` row.
 * Declared here because `holiday.service.ts` exports neither the type nor the shape and
 * `HolidayController.list` widens it to `unknown[]` — `b7-ph-marking-conventions.spec.ts`
 * declares its own for the same reason. Field names are the service's, verbatim.
 */
type RecognitionWarning = {
  code: 'HolidayRecognitionMissing'
  holiday_id: string
  date: string
  commercial_contract_id: string
  rule_kind: 'billing_recognition'
  /** DD-8's shipped default: a holiday listed in the calendar is recognised. */
  resolved_recognised: boolean
  decision: 'DD-8'
}

/**
 * The service warns for every contract with an assignment covering the holiday's DATE and
 * no recognition row — ARCHIVED holidays excluded (`h.archived_at IS NULL` in
 * `missingRecognitionWarnings`). All three contracts here hold people on every date in the
 * calendar, so "affected" is all three, and only SILENCE is a gap: a contract that answered
 * `false` is not warned about.
 */
function warningsFor(rows: readonly HolidayRow[]): RecognitionWarning[] {
  const warnings: RecognitionWarning[] = []
  for (const row of rows) {
    if (row.archived_at !== null) continue
    for (const contract of CONTRACT_ROWS) {
      const answered = row.recognitions.some(
        (recognition) => recognition.commercial_contract_id === contract.id,
      )
      if (answered) continue
      warnings.push({
        code: 'HolidayRecognitionMissing',
        holiday_id: row.id,
        date: row.date,
        commercial_contract_id: contract.id,
        rule_kind: 'billing_recognition',
        resolved_recognised: true,
        decision: 'DD-8',
      })
    }
  }
  return warnings
}

const holidayListOf = (rows: readonly HolidayRow[]) => ({
  ...listOf(rows),
  warnings: warningsFor(rows),
})

/** The 404 `notFoundOn404` translates a service's "does not exist" into. */
const notFound = (entity: string, id: string) => ({
  code: 'NotFoundException',
  message_ar: 'المورد غير موجود',
  message_en: `${entity} ${id} does not exist`,
  details: {},
  trace_id: '01JTRACE00000000000000404',
})

/**
 * `PermissionGuard`'s 403 (`platform/http/permission.guard.ts`), envelope verbatim.
 * `rostering.holiday.set_recognition` is denied to hr, to the site manager and to the
 * payroll accountant (`api/test/authz/matrix.ts`) — whether a CLIENT recognises a holiday
 * is a commercial-contract option, not an HR one — while `rostering.holiday.read` is
 * allowed to all three. So the calendar being on screen says nothing about whether the
 * matrix may be written, and this is the shape of finding out.
 */
const RECOGNITION_DENIED = {
  code: 'PermissionDenied',
  message_ar: 'ليست لديك صلاحية لهذا الإجراء',
  message_en: 'this action requires one of: rostering.holiday.set_recognition',
  details: { required: ['rostering.holiday.set_recognition'] },
  trace_id: '01JTRACE00000000000000403',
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
/** Mutable per test: the writes below mutate them, so a refetch sees the calendar as the
 *  server now holds it rather than as the test set it up. */
let calendars: HolidayCalendarRow[] = []
let holidays: HolidayRow[] = []

/** Later registrations win, so a test can override a default without unstubbing. */
function serve(method: string, path: RegExp, reply: Route['reply']) {
  routes.unshift({ method, path, reply })
}

beforeEach(() => {
  // The screen opens on the current BUSINESS year (Asia/Amman). Pin the clock inside
  // `YEAR` so the fixtures — all 2026 — stay the opening year whatever the real date is.
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-09-20T09:00:00Z'))
  routes = []
  calls = []
  calendars = SEEDED_CALENDARS.map((calendar) => ({ ...calendar }))
  holidays = SEEDED_HOLIDAYS.map((holiday) => ({ ...holiday }))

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
            message_en: `a08.spec.tsx has no route for ${recorded.method} ${recorded.path}`,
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
  vi.useRealTimers()
})

const yearOfCalendar = (calendarId: string) =>
  calendars.find((calendar) => calendar.id === calendarId)?.year

function serveSeededState() {
  // `HolidayCalendarController.list` filters on `year` and nothing else; without one it
  // returns every calendar the entity has, newest year first. That list is the only source
  // for which years A-8 can offer.
  serve('GET', /^\/api\/holiday-calendars$/, (req) => {
    const year = req.query.get('year')
    const rows = calendars.filter((calendar) => !year || calendar.year === Number(year))
    return { body: listOf([...rows].sort((a, b) => b.year - a.year)) }
  })

  serve('POST', /^\/api\/holiday-calendars$/, (req) => {
    const year = Number(req.body?.['year'])
    const existing = calendars.find((calendar) => calendar.year === year)
    if (existing) {
      // `holiday_calendar_one_per_year` — a client that disagrees about a holiday gets a
      // recognition row, never a calendar of its own (case B7).
      return {
        status: 409,
        body: {
          code: 'UniqueViolation',
          message_ar: `يوجد تقويم للسنة ${year} بالفعل`,
          message_en: `a holiday calendar already exists for ${year}`,
          details: { holiday_calendar_id: existing.id },
          trace_id: '01JTRACE00000000000000409',
        },
      }
    }
    const created: HolidayCalendarRow = {
      id: `01JCALENDAR00000000000${year}`,
      legal_entity_id: 'TAJWAL',
      year,
      unconfirmed: Boolean(req.body?.['unconfirmed']),
      holiday_count: 0,
      created_by: 'staff',
      created_at: new Date().toISOString(),
    }
    calendars = [...calendars, created]
    return { status: 201, body: created }
  })

  // `PgHolidayService.list` filters on `id`, `year` and `calendar_id` — and on nothing
  // else. There is no `archived` parameter, so the archived row arrives with the rest.
  serve('GET', /^\/api\/holidays$/, (req) => {
    const id = req.query.get('id')
    const year = req.query.get('year')
    const calendarId = req.query.get('calendar_id')
    const rows = holidays.filter((holiday) => {
      if (id && holiday.id !== id) return false
      if (calendarId && holiday.calendar_id !== calendarId) return false
      if (year && yearOfCalendar(holiday.calendar_id) !== Number(year)) return false
      return true
    })
    return {
      body: holidayListOf(
        [...rows].sort((a, b) => (a.date === b.date ? a.day_index - b.day_index : a.date < b.date ? -1 : 1)),
      ),
    }
  })

  serve('GET', /^\/api\/holidays\/([^/]+)$/, (_req, match) => {
    const row = holidays.find((holiday) => holiday.id === match[1])
    return row ? { body: row } : { status: 404, body: notFound('holiday', match[1] ?? '') }
  })

  serve('POST', /^\/api\/holidays$/, (req) => {
    const calendarId = String(req.body?.['calendar_id'] ?? CAL_2026_ID)
    const date = String(req.body?.['date'] ?? '')
    const created = holidayRow({
      id: holidayIdOf(date || `new-${holidays.length}`),
      calendar_id: calendarId,
      date,
      name_ar: String(req.body?.['name_ar'] ?? ''),
      block_id: (req.body?.['block_id'] as string | null | undefined) ?? null,
      length_days: Number(req.body?.['length_days'] ?? 1),
      day_index: Number(req.body?.['day_index'] ?? 1),
      unconfirmed: Boolean(req.body?.['unconfirmed']),
      affected_pattern_count: 0,
      recognitions: [],
      created_by: 'staff',
      created_at: new Date().toISOString(),
    })
    holidays = [...holidays, created]
    calendars = calendars.map((calendar) =>
      calendar.id === calendarId ? { ...calendar, holiday_count: calendar.holiday_count + 1 } : calendar,
    )
    return { status: 201, body: created }
  })

  serve('PUT', /^\/api\/holidays\/([^/]+)\/recognition$/, (req, match) => {
    const id = match[1] ?? ''
    const row = holidays.find((holiday) => holiday.id === id)
    if (!row) return { status: 404, body: notFound('holiday', id) }
    // `HolidayRepository.setRecognition` UPSERTS exactly the rows it is given and deletes
    // nothing: a contract that never answers keeps NO row, which is what lets the warning
    // distinguish "answered false" from "never asked".
    const sent = (req.body?.['recognitions'] as HolidayRow['recognitions'] | undefined) ?? []
    const kept = row.recognitions.filter(
      (existing) =>
        !sent.some((entry) => entry.commercial_contract_id === existing.commercial_contract_id),
    )
    const updated: HolidayRow = { ...row, recognitions: [...kept, ...sent] }
    holidays = holidays.map((holiday) => (holiday.id === id ? updated : holiday))
    return { body: updated }
  })

  serve('PUT', /^\/api\/holidays\/([^/]+)$/, (req, match) => {
    const id = match[1] ?? ''
    const row = holidays.find((holiday) => holiday.id === id)
    if (!row) return { status: 404, body: notFound('holiday', id) }
    const updated: HolidayRow = { ...row, ...(req.body as Partial<HolidayRow>) }
    holidays = holidays.map((holiday) => (holiday.id === id ? updated : holiday))
    return { body: updated }
  })

  // PD-86: archival, never deletion (INV-10). The row stays and keeps its recognitions;
  // `holiday_count` on the calendar drops because the count excludes archived rows.
  serve('POST', /^\/api\/holidays\/([^/]+)\/archive$/, (_req, match) => {
    const id = match[1] ?? ''
    const row = holidays.find((holiday) => holiday.id === id)
    if (!row) return { status: 404, body: notFound('holiday', id) }
    if (row.archived_at !== null) return { body: row }
    const archived: HolidayRow = { ...row, archived_at: '2026-09-03T09:00:00.000Z' }
    holidays = holidays.map((holiday) => (holiday.id === id ? archived : holiday))
    calendars = calendars.map((calendar) =>
      calendar.id === row.calendar_id
        ? { ...calendar, holiday_count: calendar.holiday_count - 1 }
        : calendar,
    )
    return { body: archived }
  })

  // The matrix's columns. There is no bare `GET /commercial-contracts` —
  // `commercial-contract.controller.ts` says so in a comment («a contract has no meaning
  // outside the client it belongs to») — so the only route to the set of contracts is the
  // client list plus one call per client. Reported; asserted as the surface that exists.
  serve('GET', /^\/api\/clients$/, { body: listOf(CLIENT_ROWS) })

  serve('GET', /^\/api\/clients\/([^/]+)\/commercial-contracts$/, (_req, match) => ({
    body: listOf(CONTRACTS_BY_CLIENT[match[1] ?? ''] ?? []),
  }))
}

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[A8.path]}>
        <A08Holidays screen={A8} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

// ── reading the page ────────────────────────────────────────────────────────

const callsTo = (method: string, path: RegExp) =>
  calls.filter((call) => call.method === method && path.test(call.path))

/** Everything that is not a read. Used where INV-10 and «nothing was sent» are the point. */
const mutations = () => calls.filter((call) => call.method !== 'GET')

const idempotencyKeyOf = (call: Recorded) => call.headers.get('Idempotency-Key') ?? undefined

const squash = (value: string | null | undefined) => (value ?? '').replace(/\s+/g, ' ').trim()

const pageText = () => squash(document.body.textContent)

/**
 * Did the screen ask the SERVER for that year? `PgHolidayService.list` accepts `year` and
 * `calendar_id` and they are equivalent here, so either counts — what does not count is a
 * request with neither, which asks for every year at once and then filters in the browser.
 */
function askedForYear(year: number): boolean {
  const calendarId = calendars.find((calendar) => calendar.year === year)?.id
  return callsTo('GET', /^\/api\/holidays$/).some(
    (call) => call.query.get('year') === String(year) || call.query.get('calendar_id') === calendarId,
  )
}

/**
 * The `<section class="card">` whose header matches. `Card` is a DO-NOT-EDIT primitive and
 * its header is the only stable handle on a region of this page — A-8 has five cards and
 * most of the assertions below are about ONE of them.
 */
function cardTitled(title: RegExp): HTMLElement {
  const found = Array.from(document.querySelectorAll<HTMLElement>('section.card')).find((card) =>
    title.test(card.querySelector('header')?.textContent ?? ''),
  )
  if (!found) throw new Error(`A-8 has no card titled ${title} on screen`)
  return found
}

const listCard = () => cardTitled(/قائمة العطل/)
const matrixCard = () => cardTitled(/مصفوفة الاعتراف/)

/**
 * The data rows of a card's `DataTable` — the holidays, and nothing else.
 *
 * `getAllByRole('row')` returns three kinds of `<tr>`: the header row, the body rows, and
 * the `<tfoot>` totals row `DataTable` renders whenever a table declares `footer` —
 * PRD-INV-9's «الإجمالي عن N عطلة», which the approved list card asks for and whose cells
 * are `<td>`, not `<th>` (`src/ui/DataTable.tsx`). Filtering on «has a `<td>`» alone counts
 * that totals row as a holiday, and every count below would then be reachable only by
 * DELETING the row count from an approved screen — the opposite of what INV-9 wants and of
 * what PD-6 allows.
 */
const dataRows = (card: HTMLElement) =>
  within(card)
    .getAllByRole('row')
    .filter((row) => row.querySelector('td') !== null && row.closest('tfoot') === null)

/** The row of that card carrying the holiday's date, located the way a user points at one. */
function rowFor(card: HTMLElement, date: string): HTMLElement {
  const found = dataRows(card).find((row) => (row.textContent ?? '').includes(displayed(date)))
  if (!found) {
    throw new Error(
      `no row for ${displayed(date)} in «${squash(card.querySelector('header')?.textContent)}» — ` +
        'the card is not rendering the holidays the server sent',
    )
  }
  return found
}

/** The index of the column whose header matches — how a matrix is read, by both axes. */
function columnIndex(card: HTMLElement, header: RegExp | string): number {
  const headers = Array.from(card.querySelectorAll<HTMLElement>('th'))
  const index = headers.findIndex((cell) =>
    typeof header === 'string'
      ? (cell.textContent ?? '').includes(header)
      : header.test(cell.textContent ?? ''),
  )
  if (index === -1) {
    throw new Error(
      `no column headed ${header} in «${squash(card.querySelector('header')?.textContent)}» — ` +
        `the columns are [${headers.map((cell) => squash(cell.textContent)).join(' | ')}]`,
    )
  }
  return index
}

function cellAt(row: HTMLElement, index: number): HTMLElement {
  const cell = row.querySelectorAll<HTMLElement>('td')[index]
  if (!cell) throw new Error(`row «${squash(row.textContent)}» has no cell at column ${index}`)
  return cell
}

/** The recognition cell for one (holiday, commercial contract) pair. */
function matrixCell(date: string, contractCode: string): HTMLElement {
  const card = matrixCard()
  return cellAt(rowFor(card, date), columnIndex(card, contractCode))
}

const checkboxIn = (cell: HTMLElement): HTMLInputElement | null =>
  cell.querySelector<HTMLInputElement>('input[type="checkbox"]')

function requiredCheckbox(cell: HTMLElement, why: string): HTMLInputElement {
  const box = checkboxIn(cell)
  if (!box) throw new Error(`the cell «${squash(cell.textContent)}» has no recognition control — ${why}`)
  return box
}

function treatmentSelect(cell: HTMLElement): HTMLSelectElement {
  const select = cell.querySelector<HTMLSelectElement>('select')
  if (!select) {
    throw new Error(
      'the recognition cell has no billing-treatment control — spec §5 gives A-8 a ' +
        '`billing_treatment` select per cell, and `client_holiday_recognition` cannot be ' +
        'written without one',
    )
  }
  return select
}

/** The visible label of a `<select>`'s current option — what the user actually reads. */
const selectedLabel = (select: HTMLSelectElement) =>
  squash(Array.from(select.options).find((option) => option.selected)?.textContent)

/** Choose the option carrying `label`, whatever value the wiring gave it. */
function chooseOption(select: HTMLSelectElement, label: string) {
  const option = Array.from(select.options).find((candidate) =>
    squash(candidate.textContent).includes(label),
  )
  if (!option) {
    throw new Error(
      `no «${label}» option on this control — the options are ` +
        `[${Array.from(select.options).map((candidate) => squash(candidate.textContent)).join(' | ')}]`,
    )
  }
  fireEvent.change(select, { target: { value: option.value } })
}

/** The toolbar's year control: the only `<select>` on the page offering a year. */
function yearSelect(): HTMLSelectElement {
  const found = Array.from(document.querySelectorAll<HTMLSelectElement>('select')).find((candidate) =>
    Array.from(candidate.options).some((option) => squash(option.textContent) === String(YEAR)),
  )
  if (!found) throw new Error('A-8 has no year control on screen')
  return found
}

const yearOptions = (select: HTMLSelectElement) =>
  Array.from(select.options).map((option) => squash(option.textContent))

/**
 * The value beside a `<Stat>` or `KpiCard` label. Both render the micro label and the value
 * as siblings (`src/ui/Field.tsx`, `src/ui/Card.tsx`), and `.micro` is the documented
 * Arabic micro-label class (`app/AGENTS.md`) — the only handle a dense block gives.
 */
function kpiValue(label: RegExp): string {
  const found = Array.from(document.querySelectorAll<HTMLElement>('.micro')).find((candidate) =>
    label.test(candidate.textContent ?? ''),
  )
  if (!found) throw new Error(`A-8 has no ${label} figure on screen`)
  return squash(found.nextElementSibling?.textContent)
}

function actionButton(name: RegExp, why: string): HTMLElement {
  const [button] = screen.queryAllByRole('button', { name })
  if (!button) throw new Error(`A-8 offers no ${name} control — ${why}`)
  return button
}

function rowAction(row: HTMLElement, name: RegExp, why: string): HTMLElement {
  const [button] = within(row).queryAllByRole('button', { name })
  if (!button) throw new Error(`the row «${squash(row.textContent)}» offers no ${name} — ${why}`)
  return button
}

/**
 * The open Modal/Drawer surface. Neither primitive sets `role="dialog"`
 * (`src/ui/Modal.tsx`), so the overlay is what identifies it; scoping form queries to it
 * matters because the list and the form label the same fields.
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

/** Walk a confirmation step if the screen offers one, so the tests assert what reaches the
 *  server rather than the shape of the dialogue. */
function confirmIfAsked() {
  const [confirm] = screen.queryAllByRole('button', { name: /تأكيد|نعم، / })
  if (confirm) fireEvent.click(confirm)
}

/** Wait until the year's holidays are on screen — every case starts from there. */
async function mountAndWait() {
  serveSeededState()
  mount()
  await waitFor(() =>
    expect(
      callsTo('GET', /^\/api\/holidays$/).length,
      'A-8 never asked for GET /api/holidays — it is still reading HOLIDAYS_2026',
    ).toBeGreaterThan(0),
  )
  await waitFor(() => rowFor(listCard(), EID_BLOCK[0]))
}

// ── the calendar (GET /holiday-calendars, GET /holidays?year=) ───────────────

describe('the calendar is a year on the server, not a module-level array', () => {
  it('renders the year the server sent, and none of HOLIDAYS_2026', async () => {
    serveSeededState()
    mount()

    await waitFor(() =>
      expect(
        callsTo('GET', /^\/api\/holiday-calendars$/).length,
        'A-8 never asked for GET /api/holiday-calendars — it does not know which years exist',
      ).toBeGreaterThan(0),
    )
    await waitFor(() =>
      expect(askedForYear(YEAR), 'the holiday list was not asked for by year or by calendar').toBe(
        true,
      ),
    )

    // The six days of the block are on screen — the assertion that fails if the page
    // renders nothing at all.
    for (const date of EID_BLOCK) {
      expect(await waitFor(() => rowFor(listCard(), date))).toBeTruthy()
    }
    expect(rowFor(listCard(), KING_BIRTHDAY_DATE)).toBeTruthy()

    // And `HOLIDAYS_2026`'s own entries are not. CONVENTIONS §6 is explicit that a wired
    // screen DELETES its fake-data fallback rather than commenting it out, and this is why:
    // a calendar that falls back on the seed converts `pattern_day` rows nobody agreed to
    // in the operator's head, while the server's own calendar says something else.
    for (const name of PROTOTYPE_ONLY_HOLIDAYS) {
      expect(
        screen.queryAllByText(name),
        `«${name}» is on screen and this calendar does not contain it — the list is reading HOLIDAYS_2026`,
      ).toHaveLength(0)
    }

    // Reading a calendar writes nothing. The prototype seeds a `useState` from
    // `recognisedBy` on mount, which is harmless only because it never leaves the browser.
    expect(mutations(), 'rendering the calendar sent something to the server').toHaveLength(0)
  })

  it('opens on the current business year, not on a hard-coded one', async () => {
    // 2027 in Amman while UTC is still 2026 — `new Date().getFullYear()` would open on
    // 2026; the business clock (Q-14: one timezone, Asia/Amman) says 2027.
    vi.setSystemTime(new Date('2026-12-31T22:30:00Z'))
    serveSeededState()
    mount()

    await waitFor(() => expect(askedForYear(CONFIRMED_YEAR)).toBe(true))
    expect(yearSelect().value).toBe(String(CONFIRMED_YEAR))
    expect(askedForYear(YEAR), 'the screen asked for 2026 first — it is still hard-coded').toBe(false)
  })

  it('falls back to the newest calendar when the current year has none', async () => {
    vi.setSystemTime(new Date('2029-03-01T09:00:00Z'))
    serveSeededState()
    mount()

    // No calendar for 2029 yet — the newest one the server has (2028) is the useful view,
    // not an empty state for a year nobody has created.
    await waitFor(() => expect(askedForYear(EMPTY_YEAR)).toBe(true))
    expect(yearSelect().value).toBe(String(EMPTY_YEAR))
    expect(askedForYear(2029)).toBe(false)
  })

  it('offers the years the server has calendars for, and re-asks it when one is chosen', async () => {
    await mountAndWait()

    // The prototype's `YEARS` is a module constant, `[2025, 2026, 2027]`, and 2026 is the
    // only one it can show anything for. The customer will deliver a calendar for a year
    // that list has never heard of — that is the whole shape of «أنا ما حدّدت العطل بالسنة»
    // — and a hard-coded triple makes it unreachable.
    expect(
      yearOptions(yearSelect()),
      'the year control does not offer a year the server has a calendar for',
    ).toContain(String(EMPTY_YEAR))

    fireEvent.change(yearSelect(), { target: { value: String(CONFIRMED_YEAR) } })

    await waitFor(() =>
      expect(
        askedForYear(CONFIRMED_YEAR),
        'choosing a year never reached the server — the screen is filtering a list it already had',
      ).toBe(true),
    )
    await waitFor(() => expect(rowFor(listCard(), '2027-05-25')).toBeTruthy())
    expect(
      screen.queryAllByText(displayed(EID_BLOCK[0])),
      'the previous year’s holidays are still on screen',
    ).toHaveLength(0)
  })

  it('counts the holidays the SERVER counted, not the rows it was handed', async () => {
    await mountAndWait()

    // `GET /holidays` returns EIGHT rows for 2026 — the archived one included, because
    // `PgHolidayService.list()` has no `archived_at IS NULL` filter — while the calendar's
    // own `holiday_count` says SEVEN, computed over the set that excludes it. A browser
    // counting what it was handed says 8. That gap is INV-9's whole subject: a total states
    // the set it was computed over, and here the two sets genuinely differ.
    expect(dataRows(listCard()), 'the archived holiday was dropped from the list (INV-10)').toHaveLength(
      8,
    )
    expect(
      kpiValue(/إجمالي أيام/),
      'the day count is not the number the server computed for this calendar',
    ).toBe('7')

    // ONE ROW PER DAY makes the two KPIs mean different things, which is the only way both
    // labels are true: seven DAYS across TWO holidays — the six-day block is one holiday,
    // grouped by `block_id`, plus the king's birthday.
    expect(
      kpiValue(/عدد العطل/),
      'a six-day block is ONE holiday of six days, not six holidays',
    ).toBe('2')

    // The archived row is still listed, and says what it is. INV-10: nothing is deleted,
    // because the fact that somebody once entered this date has to survive the correction.
    expect(
      squash(rowFor(listCard(), ESTIMATED_FITR_DATE).textContent),
      'the archived holiday is on screen without saying it is archived',
    ).toMatch(/مؤرشفة/)

    // And it is not offered for recognition: a client cannot be asked to bill a day that is
    // no longer a holiday.
    expect(
      dataRows(matrixCard()),
      'the recognition matrix is offering a row for an archived holiday',
    ).toHaveLength(7)
  })

  it('shows the calendar’s unconfirmed flag, and a confirmed year carries none', async () => {
    await mountAndWait()

    // «أنا ما حدّدت العطل بالسنة» (third meeting §9). The 2026 calendar is seeded
    // `unconfirmed` end to end and every number downstream of it — `day_kind`, المطلوب, the
    // client's invoice — is provisional because of it. A calendar presented as settled is
    // one nobody will ever ask the customer about.
    expect(pageText(), 'the year is provisional and the screen does not say so').toMatch(
      /تقويم غير مؤكد/,
    )

    // The control: 2027 IS confirmed, and the same screen must say nothing. A badge painted
    // unconditionally would pass the assertion above and teach the operator to ignore it.
    fireEvent.change(yearSelect(), { target: { value: String(CONFIRMED_YEAR) } })
    await waitFor(() => expect(rowFor(listCard(), '2027-01-01')).toBeTruthy())
    expect(
      screen.queryAllByText(/تقويم غير مؤكد/),
      'a confirmed calendar is being shown as unconfirmed',
    ).toHaveLength(0)
  })
})

// ── one row per day (BR-22) ─────────────────────────────────────────────────

describe('a block is six rows, not one row with a length', () => {
  it('renders every day of the block, each stating its place in it', async () => {
    await mountAndWait()

    // The prototype holds `{ date: '2026-05-27', block: 'بلوك الأضحى', days: 4 }` — ONE row
    // — and expands it locally in `expandDates()` for the month tint. That is precisely the
    // reader-expands-it model migration 0200 rejects: `UNIQUE (calendar_id, date)` is what
    // stops two blocks overlapping, and it can only do that if every day is a row.
    const rows = EID_BLOCK.map((date) => rowFor(listCard(), date))
    expect(rows, 'the block is not six rows').toHaveLength(6)

    rows.forEach((row, index) => {
      const text = squash(row.textContent)
      expect(text, `${EID_BLOCK[index]} does not name the block it belongs to`).toContain(BLOCK_NAME)
      expect(
        text,
        `${EID_BLOCK[index]} does not say which day of the block it is — day_index of length_days`,
      ).toMatch(new RegExp(`اليوم\\s*${index + 1}\\s*من\\s*6`))
    })

    expect(screen.queryByText(BLOCK_ID), 'the holiday block id leaked into the human surface').toBeNull()

    // DS-11 / DS-51: every date, amount, hour and code is monospace and LTR-isolated inside
    // the RTL page. A date that inherits RTL renders its segments in the wrong order at the
    // boundary between Arabic and digits — 25/05/2026 read as 2026/05/25.
    const firstDay = within(rows[0]!).getByText(displayed(EID_BLOCK[0]))
    expect(firstDay.closest('.num'), 'the holiday date is not rendering through .num').toBeTruthy()
  })

  it('leaves a single day without a block, and does not dress it as one', async () => {
    await mountAndWait()

    // `holiday_block_shape`: `(length_days = 1) = (block_id IS NULL)`. A one-day holiday
    // carries no block id AT ALL — not an empty string, not a block of one — so a screen
    // that renders «اليوم 1 من 1» beside the king's birthday is describing a structure the
    // CHECK constraint forbids, and a form built to match it would post rows the DB refuses.
    const single = squash(rowFor(listCard(), KING_BIRTHDAY_DATE).textContent)
    expect(single, 'a single-day holiday is being shown as a block of one').not.toMatch(
      /اليوم\s*\d+\s*من/,
    )
    expect(single, 'a single-day holiday is carrying a block id').not.toContain(BLOCK_ID)

    // The pair: the same assertion on a row that IS in a block must find the opposite. One
    // half alone would be satisfied by a screen that renders the label nowhere.
    expect(squash(rowFor(listCard(), EID_BLOCK[2]).textContent)).toMatch(/اليوم\s*3\s*من\s*6/)
  })

  it('names the holiday in a tooltip on every PH day of the year overview', async () => {
    await mountAndWait()

    // The overview paints a PH day as an amber cell carrying only the day number. The
    // name used to live in a native `title=` — ~1 s delay, never shown on touch — so
    // every holiday cell now carries its own `role="tooltip"` with the name, the date,
    // the place in the block («اليوم N من M», no block id) and the live affected-pattern count.
    const third = screen.getByTestId(`ph-day-${EID_BLOCK[2]}`)
    const tip = within(third).getByRole('tooltip', { hidden: true })
    const text = squash(tip.textContent)
    expect(text).toContain(BLOCK_NAME)
    expect(text).toContain(displayed(EID_BLOCK[2]))
    expect(text).toMatch(/اليوم\s*3\s*من\s*6/)
    // The block id is an internal key — it stays in the list row, not in the hover card.
    expect(text).not.toContain(BLOCK_ID)
    expect(text).toMatch(/أنماط متأثرة:\s*4/)
    expect(within(tip).getByText(displayed(EID_BLOCK[2])).closest('.num')).toBeTruthy()

    // A single day carries no block line, and the archived Fitr row is not a PH day at all.
    const single = within(screen.getByTestId(`ph-day-${KING_BIRTHDAY_DATE}`)).getByRole('tooltip', { hidden: true })
    expect(squash(single.textContent)).toContain(KING_BIRTHDAY_NAME)
    expect(squash(single.textContent)).not.toMatch(/اليوم\s*\d+\s*من/)
    expect(screen.queryByTestId(`ph-day-${ESTIMATED_FITR_DATE}`)).toBeNull()
  })

  it('shows how many live patterns each DAY actually affects (PD-66)', async () => {
    await mountAndWait()

    // `affected_pattern_count` is never stored: it is the live count of patterns carrying a
    // `public_holiday` on that date, recomputed on every read. It is what tells the operator
    // that this calendar entry is doing something — and PD-66 is why it varies WITHIN one
    // block: 2026-05-29 is a Friday, already a rest day in the eight-hour patterns, and a
    // holiday converts a WORK day only. Four patterns on the 25th, one on the 29th.
    const card = listCard()
    const column = columnIndex(card, /أنماط متأثرة/)
    expect(squash(cellAt(rowFor(card, EID_BLOCK[0]), column).textContent)).toBe('4')
    expect(
      squash(cellAt(rowFor(card, REST_FRIDAY), column).textContent),
      'the rest Friday inside the block is being shown as affecting the same patterns as a work day',
    ).toBe('1')
  })

  it('flags the unconfirmed DAYS, and only those', async () => {
    await mountAndWait()

    // The flag lives on the DAY as well as on the year (`holiday.unconfirmed`, migration
    // 0200) because that is how the calendar gets settled: the customer answers one date at
    // a time. The king's birthday is the one 2026 date that has been confirmed; the six
    // block days and the archived estimate have not.
    const flagged = dataRows(listCard()).filter((row) => /غير مؤكد/.test(row.textContent ?? ''))
    expect(
      flagged,
      'the per-day unconfirmed flag is not coming from the row — seven of the eight carry it',
    ).toHaveLength(7)
    expect(
      squash(rowFor(listCard(), KING_BIRTHDAY_DATE).textContent),
      'the one confirmed day of 2026 is being shown as unconfirmed',
    ).not.toMatch(/غير مؤكد/)
  })
})

// ── the recognition matrix (FR-FRI-11, case B7) ─────────────────────────────

describe('one calendar, two conventions — the matrix is contracts × holidays', () => {
  it('gives every commercial contract the server sent a column of its own', async () => {
    await mountAndWait()

    await waitFor(() =>
      expect(
        callsTo('GET', /^\/api\/clients$/).length,
        'A-8 never asked who the clients are — the matrix columns are still `CLIENTS`',
      ).toBeGreaterThan(0),
    )
    for (const client of CLIENT_ROWS) {
      await waitFor(() =>
        expect(
          callsTo('GET', new RegExp(`^/api/clients/${client.id}/commercial-contracts$`)).length,
          `«${client.name_ar}»'s contracts were never fetched — and there is no bare ` +
            'GET /commercial-contracts to fetch them all with',
        ).toBeGreaterThan(0),
      )
    }

    // `client_holiday_recognition`'s primary key is (commercial_contract_id, holiday_id), so
    // the column IS a contract: two live versions of one client's contract are two answers,
    // and a column headed by a client id cannot be written to that table without guessing
    // which one. Header carries both — the contract code to identify it, the client name so
    // a human can find it.
    const card = matrixCard()
    for (const contract of CONTRACT_ROWS) {
      const header = Array.from(card.querySelectorAll<HTMLElement>('th'))[
        columnIndex(card, contract.code)
      ]
      const client = CLIENT_ROWS.find((candidate) => candidate.id === contract.client_id)
      expect(
        squash(header?.textContent),
        `the ${contract.code} column does not say whose contract it is`,
      ).toContain(client?.name_ar ?? '')
    }

    for (const name of PROTOTYPE_ONLY_CLIENTS) {
      expect(
        screen.queryAllByText(new RegExp(name)),
        `«${name}» is on screen and the server never sent it — the matrix is reading CLIENTS`,
      ).toHaveLength(0)
    }
  })

  it('shows both conventions on the one holiday row, and says the payroll effect is binding', async () => {
    await mountAndWait()

    // Case B7 in one row. Maint marks the block and is billed `as_holiday`; Golden treats it
    // as plain rest and is billed `as_worked`. TWO CONVENTIONS ON ONE CALENDAR — the reason
    // the case is not two calendars, and the reason the cell carries two values rather than
    // one tick.
    const maint = matrixCell(EID_BLOCK[0], MAINT_CODE)
    expect(
      requiredCheckbox(maint, 'FR-FRI-11 makes recognition a per-contract answer').checked,
      'Maint recognises the block and the matrix says otherwise',
    ).toBe(true)
    expect(selectedLabel(treatmentSelect(maint))).toContain(TREATMENT_LABELS.as_holiday)

    const golden = matrixCell(EID_BLOCK[0], GOLDEN_CODE)
    expect(
      requiredCheckbox(golden, 'FR-FRI-11 makes recognition a per-contract answer').checked,
      'Golden does not recognise the block and the matrix says otherwise',
    ).toBe(false)
    expect(selectedLabel(treatmentSelect(golden))).toContain(TREATMENT_LABELS.as_worked)

    // `billing_treatment` is stored in English because it is a database CHECK. Those are
    // three phrases no Arabic-speaking operations manager should ever be shown, and
    // «as_worked» beside a holiday reads as a statement about the roster, wrongly.
    for (const raw of ['as_worked', 'as_holiday', 'not_billed']) {
      expect(
        screen.queryAllByText(new RegExp(raw)),
        `«${raw}» is being shown to the user instead of its Arabic label`,
      ).toHaveLength(0)
    }

    // And the sentence that stops the tick being read as a payroll switch. The internal
    // effect — `pattern_day.day_kind = public_holiday`, المطلوب dropping by that day's
    // seconds — is BINDING on every client in the legal entity whatever this cell says.
    // Nothing on the prototype distinguishes the two, and the cell looks like a switch that
    // would change both.
    // The word is «الفوترة» and not the looser /فوتر/: «لا تفوتر» is one of the three
    // treatment labels this very test already required in every cell, so a regex that
    // accepted it would be satisfied by the selects alone and could never fail. What has to
    // be on screen is the SENTENCE — this column is the billing face, the payroll one is
    // not on offer here.
    const matrix = squash(matrixCard().textContent)
    expect(matrix, 'the matrix does not say the internal payroll effect is binding').toMatch(/ملزم/)
    expect(matrix, 'the matrix does not say the cell is about billing').toMatch(/الفوترة/)
  })

  it('PUTs one contract’s answer on one holiday, and writes nobody who was silent', async () => {
    await mountAndWait()

    fireEvent.click(
      requiredCheckbox(
        matrixCell(EID_BLOCK[0], GOLDEN_CODE),
        'gate.md §3.10 toggles a client’s recognition of one holiday from this screen',
      ),
    )

    const [put] = await waitFor(() => {
      const requests = callsTo('PUT', /\/recognition$/)
      if (requests.length === 0) throw new Error('toggling a recognition cell sent nothing')
      return requests
    })

    expect(put?.path).toBe(`/api/holidays/${holidayIdOf(EID_BLOCK[0])}/recognition`)

    const sent = (put?.body?.['recognitions'] ?? []) as HolidayRow['recognitions']
    expect(
      sent.map((entry) => entry.commercial_contract_id),
      'the toggle wrote more contracts than the one cell the user pressed — the prototype’s ' +
        'column-header shortcut ticks a whole client at once, and here that would answer DD-8 ' +
        'on behalf of everyone',
    ).toEqual([GOLDEN_CONTRACT_ID])
    expect(sent[0]?.recognised, 'the answer the user gave did not reach the server').toBe(true)
    // `putHolidayRecognitionSchema` requires all three fields on every entry, so the flip has
    // to carry the treatment the cell already had. A body that omitted it would be rejected;
    // one that defaulted it would silently re-bill the day.
    expect(sent[0]?.billing_treatment, 'the flip rewrote a billing treatment nobody changed').toBe(
      'as_worked',
    )
    expect(
      sent.some((entry) => entry.commercial_contract_id === SILENT_CONTRACT_ID),
      'the silent contract was written along with the toggle — DD-8 is REPORTED, never written',
    ).toBe(false)

    // Two deliberate toggles are two intentions; one toggle clicked twice on a slow
    // connection is not two answers to reconcile.
    expect(idempotencyKeyOf(put!), 'the recognition went out without an Idempotency-Key').toBeTruthy()

    // Only that one holiday, and only that one endpoint. The payroll face is not A-8's to
    // change: `day_kind` follows the calendar, not the client (FR-FRI-11), and R-7 reads the
    // projections directly.
    expect(callsTo('PUT', /\/recognition$/)).toHaveLength(1)
    expect(
      calls.filter((call) => /required-hours|roster-hours|patterns/.test(call.path)).map((call) => call.path),
      'A-8 reached for the payroll side while editing a billing option',
    ).toHaveLength(0)
  })

  it('sends the billing treatment as the API enum, never as its Arabic label', async () => {
    await mountAndWait()

    chooseOption(treatmentSelect(matrixCell(EID_BLOCK[0], GOLDEN_CODE)), TREATMENT_LABELS.as_holiday)

    const [put] = await waitFor(() => {
      const requests = callsTo('PUT', /\/recognition$/)
      if (requests.length === 0) throw new Error('choosing a billing treatment sent nothing')
      return requests
    })

    const sent = (put?.body?.['recognitions'] ?? []) as HolidayRow['recognitions']
    // The user picks «تحتسب كعطلة»; the column is `billing_treatment` and the CHECK
    // constraint allows three English words. A screen that posts the label is answered with
    // a 422 from `putHolidayRecognitionSchema` — or worse, by a database that accepts
    // whatever the schema let through.
    expect(sent[0]?.billing_treatment, 'the treatment did not reach the server as `as_holiday`').toBe(
      'as_holiday',
    )
    expect(
      sent[0]?.recognised,
      'changing how a recognised-or-not day is billed silently changed whether it is recognised',
    ).toBe(false)
    for (const label of Object.values(TREATMENT_LABELS)) {
      expect(
        JSON.stringify(put?.body ?? {}),
        `the Arabic label «${label}» was sent to the server`,
      ).not.toContain(label)
    }
  })

  it('re-reads the holiday from the server instead of trusting what it just sent', async () => {
    await mountAndWait()
    const readsBefore = callsTo('GET', /^\/api\/holidays$/).length

    fireEvent.click(
      requiredCheckbox(matrixCell(EID_BLOCK[0], GOLDEN_CODE), 'the matrix is editable'),
    )

    // The server owns `client_holiday_recognition`, so the mutation invalidates the list
    // rather than splicing its own optimistic value into local state. The prototype's
    // `useState` map is the failure this guards: two operators editing the same calendar see
    // two different matrices, and the one who reloads last believes the other never worked.
    await waitFor(() =>
      expect(
        callsTo('GET', /^\/api\/holidays$/).length,
        'the holiday list was not re-read after the recognition was written',
      ).toBeGreaterThan(readsBefore),
    )
    await waitFor(() =>
      expect(
        requiredCheckbox(matrixCell(EID_BLOCK[0], GOLDEN_CODE), 'the matrix is editable').checked,
        'the cell does not show what the server now holds',
      ).toBe(true),
    )
    // And only that cell moved: `setRecognition` upserts what it was given and deletes
    // nothing, so Maint's answer on the same holiday is untouched.
    expect(
      requiredCheckbox(matrixCell(EID_BLOCK[0], MAINT_CODE), 'the matrix is editable').checked,
    ).toBe(true)
  })

  it('shows the API’s refusal when the write is denied, and leaves the cell as the server has it', async () => {
    serveSeededState()
    serve('PUT', /^\/api\/holidays\/([^/]+)\/recognition$/, {
      status: 403,
      body: RECOGNITION_DENIED,
    })
    mount()
    await waitFor(() => rowFor(listCard(), EID_BLOCK[0]))

    fireEvent.click(
      requiredCheckbox(matrixCell(EID_BLOCK[0], GOLDEN_CODE), 'the matrix is editable'),
    )

    // `rostering.holiday.set_recognition` is denied to hr, to the site manager and to the
    // payroll accountant while `rostering.holiday.read` is allowed to all of them — the
    // calendar being on screen says nothing about whether this matrix may be written. The
    // sidebar is not the security boundary; the API is.
    await waitFor(() =>
      expect(
        screen.getAllByText(RECOGNITION_DENIED.message_ar).length,
        'the write was refused and the user was not told what the server said',
      ).toBeGreaterThan(0),
    )
    expect(
      requiredCheckbox(matrixCell(EID_BLOCK[0], GOLDEN_CODE), 'the matrix is editable').checked,
      'the cell is showing a recognition the server refused to record',
    ).toBe(false)
  })
})

// ── the gap is reported, not filled (DD-8) ──────────────────────────────────

describe('a contract that never answered is a warning, not an unticked box', () => {
  it('marks the silent contract’s cells undetermined and names DD-8’s default', async () => {
    await mountAndWait()

    // `GET /holidays` carries `warnings[]` beside `rows` — one per (holiday × silent
    // contract) — because that response is what this matrix renders from, so the empty cell
    // and the reason it is empty arrive together. DD-8 is OPEN with customer commercial: its
    // shipped default is «a holiday listed in the calendar is recognised», REPORTED and
    // never written, and `client_holiday_recognition` keeps exactly the rows a human chose.
    const silent = matrixCell(EID_BLOCK[0], SILENT_CODE)
    expect(
      squash(silent.textContent),
      'the cell for a contract that never answered looks exactly like one that answered «no»',
    ).toMatch(/غير محدد/)

    const matrix = squash(matrixCard().textContent)
    expect(matrix, 'nothing on the matrix names the decision the empty cells resolve through').toMatch(
      /DD-8/,
    )
    expect(
      matrix,
      'the matrix does not say which way the default resolves — an operator cannot chase an ' +
        'answer they cannot see the consequence of',
    ).toMatch(/معترف/)
  })

  it('says nothing about the contracts that answered — silence is the only gap', async () => {
    await mountAndWait()

    // The control. A screen that marks every unticked cell «غير محدد» would pass the case
    // above and be wrong about Golden on every row: Golden ANSWERED, and «no» is a decision
    // the client made, not a question nobody asked. Fourteen undetermined cells means the
    // screen is reading the tick; zero means it is ignoring the warnings; seven means it is
    // reading `warnings[]`.
    const undetermined = LIVE_2026.flatMap((date) =>
      [MAINT_CODE, GOLDEN_CODE, SILENT_CODE]
        .filter((code) => /غير محدد/.test(matrixCell(date, code).textContent ?? ''))
        .map((code) => `${date}:${code}`),
    )
    expect(
      undetermined,
      'the undetermined cells are not the seven the server warned about',
    ).toEqual(LIVE_2026.map((date) => `${date}:${SILENT_CODE}`))

    // And nothing was written to fill them. The whole point of the warning is that the
    // default is reported.
    expect(mutations(), 'the screen answered DD-8 on the customer’s behalf').toHaveLength(0)
  })
})

// ── removal is archival (INV-10) ────────────────────────────────────────────

describe('a holiday is archived, never deleted', () => {
  it('archives through POST /holidays/{id}/archive and sends no DELETE anywhere', async () => {
    await mountAndWait()

    fireEvent.click(
      rowAction(
        rowFor(listCard(), KING_BIRTHDAY_DATE),
        /أرشفة/,
        'PD-86 gives A-8 the only route out of a holiday entered in error',
      ),
    )
    confirmIfAsked()

    const [archive] = await waitFor(() => {
      const posts = callsTo('POST', /\/archive$/)
      if (posts.length === 0) throw new Error('the archive control sent nothing')
      return posts
    })
    expect(archive?.path).toBe(`/api/holidays/${HOL_KING_ID}/archive`)
    expect(idempotencyKeyOf(archive!)).toBeTruthy()

    // INV-10: nothing in this system is deleted. `archived_at` is set and the row stays,
    // because archiving reverts the `pattern_day` conversion and every month already
    // computed against it has to remain explicable. There is no DELETE route to call.
    expect(
      calls.filter((call) => call.method === 'DELETE'),
      'A-8 sent a DELETE — nothing in this system is deleted (INV-10)',
    ).toHaveLength(0)

    // The count follows the SERVER: `holiday_count` drops to six because the calendar's own
    // subquery excludes archived rows, while the list still returns all eight. A screen that
    // counted its rows would still say eight, and one that hard-coded the seven it read a
    // moment ago would still say seven.
    await waitFor(() => expect(kpiValue(/إجمالي أيام/), 'the day count did not follow the archive').toBe('6'))
    await waitFor(() =>
      expect(
        squash(rowFor(listCard(), KING_BIRTHDAY_DATE).textContent),
        'the archived holiday is still presented as a live one',
      ).toMatch(/مؤرشفة/),
    )
    expect(
      dataRows(matrixCard()),
      'an archived holiday is still being offered for client recognition',
    ).toHaveLength(6)
  })
})

// ── entering a calendar (POST /holidays, POST /holiday-calendars) ───────────

describe('what the customer finally answers is entered as rows', () => {
  it('creates a four-day block as four rows sharing one id, each with its own key', async () => {
    await mountAndWait()

    fireEvent.click(actionButton(/عطلة جديدة/, 'spec §5 gives A-8 holiday CRUD with block and length'))
    const form = openDialog()
    fireEvent.change(fieldControl(/التاريخ/, form), { target: { value: CORRECTED_FITR[0] } })
    fireEvent.change(fieldControl(/الاسم/, form), { target: { value: CORRECTED_FITR_NAME } })
    fireEvent.change(fieldControl(/عدد الأيام/, form), { target: { value: '4' } })
    fireEvent.click(within(form).getByRole('button', { name: /حفظ/ }))

    await waitFor(() => {
      if (callsTo('POST', /^\/api\/holidays$/).length === 0) {
        throw new Error('the new-holiday form sent nothing')
      }
    })

    // Four days, four rows — because `UNIQUE (calendar_id, date)` is what stops two blocks
    // overlapping and it can only see dates that exist as rows. `createHolidaySchema`'s
    // superRefine says the same thing from the other side: a block of more than one day MUST
    // carry the id that groups it, and a block of one day must not.
    await waitFor(() =>
      expect(
        callsTo('POST', /^\/api\/holidays$/).length,
        'a four-day block was posted as fewer than four rows',
      ).toBe(4),
    )
    const written = callsTo('POST', /^\/api\/holidays$/)
    expect(written.map((call) => call.body?.['date'])).toEqual([...CORRECTED_FITR])
    expect(written.map((call) => call.body?.['day_index'])).toEqual([1, 2, 3, 4])
    expect(written.map((call) => call.body?.['length_days'])).toEqual([4, 4, 4, 4])
    expect(written.map((call) => call.body?.['calendar_id'])).toEqual(Array(4).fill(CAL_2026_ID))

    const blockIds = written.map((call) => call.body?.['block_id'])
    expect(blockIds[0], 'a multi-day block was posted without the id that groups it').toBeTruthy()
    expect(new Set(blockIds).size, 'the four days of one block were given four different ids').toBe(1)

    // Four DIFFERENT rows are four different intentions. One key reused across them would be
    // read as a retry of the first and answered with the first row's response — three days
    // of the block would silently never exist.
    const keys = written.map((call) => idempotencyKeyOf(call))
    expect(keys.every((key) => Boolean(key)), 'a row went out without an Idempotency-Key').toBe(true)
    expect(new Set(keys).size, 'the four rows shared one Idempotency-Key — three would be deduped').toBe(4)
  })

  it('creates the calendar of a year the server has none for', async () => {
    await mountAndWait()

    fireEvent.click(actionButton(/تقويم سنة جديدة/, 'spec §5 gives A-8 a calendar per year'))
    const form = openDialog()
    fireEvent.change(fieldControl(/السنة/, form), { target: { value: String(NEW_YEAR) } })
    fireEvent.click(within(form).getByRole('button', { name: /حفظ/ }))

    const [post] = await waitFor(() => {
      const requests = callsTo('POST', /^\/api\/holiday-calendars$/)
      if (requests.length === 0) throw new Error('the new-calendar form sent nothing')
      return requests
    })

    // `createHolidayCalendarSchema` types `year` as `z.int()`: a form that posts the string
    // its `<input>` holds is answered with a 422 that names a field the user filled in
    // correctly.
    expect(post?.body?.['year'], 'the year was posted as a string, not an integer').toBe(NEW_YEAR)
    expect(
      typeof post?.body?.['unconfirmed'],
      'the create payload cannot say the year is unconfirmed — and every calendar this ' +
        'customer has given us so far is',
    ).toBe('boolean')
    expect(idempotencyKeyOf(post!)).toBeTruthy()

    // The calendar list is the source of truth for which years exist, so the mutation
    // invalidates it rather than pushing the response into local state.
    await waitFor(() =>
      expect(
        yearOptions(yearSelect()),
        'the new year never appeared in the year control — the calendars were not re-read',
      ).toContain(String(NEW_YEAR)),
    )
  })
})
