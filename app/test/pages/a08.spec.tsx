import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  BillingTreatment,
  ClientRow,
  CommercialContractRow,
  HolidayCalendarRow,
  HolidayImpact,
  HolidayRow,
} from '@tajwal/contracts'
import A08Holidays from '../../src/pages/admin/A08Holidays'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'
import { TESTIDS } from '../../src/testids'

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
 * And the flag on top of all four: CONFIRMATION IS PER BLOCK, BY AN EXPLICIT ACT (A-8
 * redesign, migration 0610). The 2026 calendar ships unconfirmed — «أنا ما حدّدت العطل
 * بالسنة» (third meeting §9) — and a BLOCK (the rows sharing a `block_id`, or the single
 * row whose `block_id` is null) is confirmed or unconfirmed as one unit. The calendar's
 * status is DERIVED from its active blocks; a calendar presented as settled is one nobody
 * will ever ask the customer about, and this one is the input to `pattern_day.day_kind`,
 * to المطلوب, and to every client's invoice.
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
 *   `affected_pattern_count`, `confirmed_at`, `confirmation_status`, `block_count`,
 *   `archived_at` and the `recognitions[]` array are the fields `holiday.service.ts`
 *   actually selects. Both holiday endpoints answer in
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
 *   «تقويم غير مؤكد» / «تقويم مؤكد جزئياً» / «تقويم مؤكد» — the calendar's DERIVED
 *   `confirmation_status` badge beside the year control, with `<confirmed>/<block>` كتلة.
 *   «مؤكدة» / «غير مؤكدة» — the per-BLOCK confirmation badge, on every row of the block,
 *   with the audit line «أكّدها <name> · <date>» under a confirmed one.
 *   «تأكيد العطلة» / «إلغاء التأكيد» / «تأكيد المحدد» — the three explicit acts: one block,
 *   the reverse of one block, and every selected block in a single bulk request.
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
  series_id: MAINT_CONTRACT_ID,
  contract_number: MAINT_CODE,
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
  series_id: GOLDEN_CONTRACT_ID,
  contract_number: GOLDEN_CODE,
}

const SILENT_CONTRACT: CommercialContractRow = {
  ...MAINT_CONTRACT,
  id: SILENT_CONTRACT_ID,
  client_id: SILENT_ID,
  series_id: SILENT_CONTRACT_ID,
  contract_number: SILENT_CODE,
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

const CONFIRMED_AT = '2026-01-02T06:30:00.000Z'
const CONFIRMED_BY = '01JUSER000000000000STAFF'
const CONFIRMED_BY_NAME = 'سامر العلي'

const holidayRow = (
  over: Partial<HolidayRow> & { id: string; date: string; name_ar: string },
): HolidayRow => ({
  calendar_id: CAL_2026_ID,
  block_id: null,
  length_days: 1,
  day_index: 1,
  // Confirmation is a whole-BLOCK fact, identical on every member. The default fixture is
  // confirmed; the unconfirmed rows (the Eid block, the archived estimate) override it.
  confirmed_at: CONFIRMED_AT,
  confirmed_by: CONFIRMED_BY,
  confirmed_by_display_name: CONFIRMED_BY_NAME,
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
  // The one 2026 block the customer HAS confirmed. Everything else in this calendar is a
  // guess, and the difference has to be visible per BLOCK, not only per year.
})

const ESTIMATED_FITR = holidayRow({
  id: HOL_FITR_ID,
  date: ESTIMATED_FITR_DATE,
  name_ar: ESTIMATED_FITR_NAME,
  confirmed_at: null,
  confirmed_by: null,
  confirmed_by_display_name: null,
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
    // The whole block is unconfirmed as ONE unit: every member carries the same null.
    confirmed_at: null,
    confirmed_by: null,
    confirmed_by_display_name: null,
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
    // tags the whole calendar (spec §6, gate.md §2's `seed-idempotent` row). Two active
    // blocks — the king's birthday (confirmed) and the six-day Eid run (unconfirmed) — so
    // the derived status is `partial`.
    confirmation_status: 'partial',
    block_count: 2,
    confirmed_block_count: 1,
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
    confirmation_status: 'confirmed',
    block_count: 2,
    confirmed_block_count: 2,
    holiday_count: 2,
    created_by: 'seed',
    created_at: '2026-08-30T06:00:00.000Z',
  },
  {
    id: CAL_2028_ID,
    legal_entity_id: 'TAJWAL',
    year: EMPTY_YEAR,
    confirmation_status: 'unconfirmed',
    block_count: 0,
    confirmed_block_count: 0,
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

const holidayListOf = (rows: readonly HolidayRow[]) => {
  const active = rows.filter((row) => row.archived_at === null)
  return {
    rows,
    total_row_count: rows.length,
    totals: {
      active_count: active.length,
      warning_pair_count: warningsFor(rows).length,
      affected_pattern_count: active.reduce((sum, row) => sum + row.affected_pattern_count, 0),
    },
    warnings: warningsFor(rows),
  }
}

/** A BLOCK: the rows sharing a `block_id`, or the single row whose `block_id` is null. */
const blockKey = (holiday: HolidayRow) => holiday.block_id ?? holiday.id

/** The block key behind every sent id — the server expands any member id to its whole block. */
function touchedBlocks(ids: readonly string[]): Set<string> {
  const touched = new Set<string>()
  for (const id of ids) {
    const row = holidays.find((holiday) => holiday.id === id)
    if (row) touched.add(blockKey(row))
  }
  return touched
}

/** Every member row of every touched block — the `HolidayConfirmationResponse.rows` set. */
const membersOf = (touched: ReadonlySet<string>) =>
  holidays.filter((holiday) => touched.has(blockKey(holiday)))

/** The quiet impact: no live pattern, no classification, no payslip. A test overrides it. */
const NO_IMPACT: HolidayImpact = {
  block_id: null,
  holiday_ids: [],
  dates: [],
  tier: 'none',
  affected_pattern_count: 0,
  affected_contract_count: 0,
  classified_day_count: 0,
  unpaid_payslip_count: 0,
  paid_payslip_count: 0,
  paid_period_refs: [],
  locked: false,
}

/** The impact the dialog should read, with only the fields a case cares about overridden. */
const impactFixture = (over: Partial<HolidayImpact>): HolidayImpact => ({ ...NO_IMPACT, ...over })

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

function serveSeededState(contractsByClient: Record<string, CommercialContractRow[]> = CONTRACTS_BY_CLIENT) {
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
      confirmation_status: 'unconfirmed',
      block_count: 0,
      confirmed_block_count: 0,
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
      // A new holiday is created UNCONFIRMED; only an explicit act confirms it.
      confirmed_at: null,
      confirmed_by: null,
      confirmed_by_display_name: null,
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

  // The way back (the job-title/client convention, same permission, `activate` on the
  // trail): `archived_at` cleared, the count restored. Idempotent on a live row.
  serve('POST', /^\/api\/holidays\/([^/]+)\/unarchive$/, (_req, match) => {
    const id = match[1] ?? ''
    const row = holidays.find((holiday) => holiday.id === id)
    if (!row) return { status: 404, body: notFound('holiday', id) }
    if (row.archived_at === null) return { body: row }
    const restored: HolidayRow = { ...row, archived_at: null }
    holidays = holidays.map((holiday) => (holiday.id === id ? restored : holiday))
    calendars = calendars.map((calendar) =>
      calendar.id === row.calendar_id
        ? { ...calendar, holiday_count: calendar.holiday_count + 1 }
        : calendar,
    )
    return { body: restored }
  })

  // Confirmation is per BLOCK, by an explicit act. Both routes expand any member id to its
  // whole block, stamp every member in one step and answer `{ rows }` — every member of
  // every touched block, which is the contract's `HolidayConfirmationResponse`.
  serve('POST', /^\/api\/holidays\/confirm$/, (req) => {
    const ids = (req.body?.['holiday_ids'] as string[] | undefined) ?? []
    const touched = touchedBlocks(ids)
    holidays = holidays.map((holiday) =>
      touched.has(blockKey(holiday)) && holiday.archived_at === null
        ? {
            ...holiday,
            confirmed_at: '2026-09-20T09:30:00.000Z',
            confirmed_by: CONFIRMED_BY,
            confirmed_by_display_name: CONFIRMED_BY_NAME,
          }
        : holiday,
    )
    return { body: { rows: membersOf(touched) } }
  })

  serve('POST', /^\/api\/holidays\/unconfirm$/, (req) => {
    const ids = (req.body?.['holiday_ids'] as string[] | undefined) ?? []
    const touched = touchedBlocks(ids)
    holidays = holidays.map((holiday) =>
      touched.has(blockKey(holiday))
        ? { ...holiday, confirmed_at: null, confirmed_by: null, confirmed_by_display_name: null }
        : holiday,
    )
    return { body: { rows: membersOf(touched) } }
  })

  // `GET /holidays/impact?calendar_id=&dates=` — the new-holiday form's pre-check over the
  // dates a block WOULD occupy. Quiet by default; the paid-month case overrides it.
  serve('GET', /^\/api\/holidays\/impact$/, (req) => ({
    body: { ...NO_IMPACT, dates: (req.query.get('dates') ?? '').split(',').filter(Boolean) },
  }))

  // `GET /holidays/{id}/impact` is computed live over the whole block of `{id}`. The default
  // is the quiet tier (`none`, never locked); a test overrides it with `serve(...)`.
  serve('GET', /^\/api\/holidays\/([^/]+)\/impact$/, (_req, match) => {
    const row = holidays.find((holiday) => holiday.id === match[1])
    const members = row ? holidays.filter((holiday) => blockKey(holiday) === blockKey(row)) : []
    return {
      body: {
        ...NO_IMPACT,
        block_id: row?.block_id ?? null,
        holiday_ids: members.map((holiday) => holiday.id),
        dates: members.map((holiday) => holiday.date),
      } satisfies HolidayImpact,
    }
  })

  // The matrix's columns. There is no bare `GET /commercial-contracts` —
  // `commercial-contract.controller.ts` says so in a comment («a contract has no meaning
  // outside the client it belongs to») — so the only route to the set of contracts is the
  // client list plus one call per client. Reported; asserted as the surface that exists.
  serve('GET', /^\/api\/clients$/, { body: listOf(CLIENT_ROWS) })

  serve('GET', /^\/api\/clients\/([^/]+)\/commercial-contracts$/, (_req, match) => ({
    body: listOf(contractsByClient[match[1] ?? ''] ?? []),
  }))
}

function mount(path = A8.path) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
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

/**
 * Confirm the open impact dialog's primary act, once its impact has loaded. The dialog keeps
 * the button DISABLED while the impact is in flight or the block is locked behind paid
 * payroll, so the click has to wait for `disabled === false` — that is the safety the case
 * asserts, not a timing convenience.
 */
async function confirmImpact(name: RegExp) {
  const dialog = openDialog()
  const button = within(dialog).getByRole('button', { name })
  await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false))
  fireEvent.click(button)
}

/** Wait until the year's holidays are on screen — every case starts from there. */
async function mountAndWait(path = A8.path) {
  serveSeededState()
  mount(path)
  await waitFor(() =>
    expect(
      callsTo('GET', /^\/api\/holidays$/).length,
      'A-8 never asked for GET /api/holidays — it is still reading HOLIDAYS_2026',
    ).toBeGreaterThan(0),
  )
  // TWO reads: the paged list AND the bounded calendar projection the year grid renders from.
  // The block selection resolves its representative ids against the projection, so a case
  // that ticks a block has to wait for it too.
  await waitFor(() => expect(callsTo('GET', /^\/api\/holidays$/).length).toBeGreaterThan(1))
  await waitFor(() => rowFor(listCard(), EID_BLOCK[0]))
}

/** Mount after mutating the seeded arrays — the stub reads them at fetch time. */
async function mountAfter(mutate: () => void) {
  serveSeededState()
  mutate()
  mount()
  await waitFor(() => expect(callsTo('GET', /^\/api\/holidays$/).length).toBeGreaterThan(1))
  await waitFor(() => rowFor(listCard(), EID_BLOCK[0]))
}

/** The block-selection checkbox of a list row, located the way a user points at it. */
const selectCheckbox = (row: HTMLElement, name: string) =>
  within(row).getByRole('checkbox', { name: `تحديد ${name}` }) as HTMLInputElement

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

    // The strict list schema has no archive filter. A-8's default active projection hides
    // the archived row locally, while the server's totals still describe the full response.
    expect(dataRows(listCard()), 'the active archive projection was not applied locally').toHaveLength(7)
    expect(
      kpiValue(/إجمالي أيام/),
      'the day count is not the number the server computed for this calendar',
    ).toBe('7')

    // ONE ROW PER DAY makes the two KPIs mean different things, which is the only way both
    // labels are true: seven DAYS across TWO holidays — the six-day block is one holiday,
    // grouped by `block_id`, plus the king's birthday.
    expect(
      kpiValue(/أيام العطل الرسمية/),
      'the active holiday count is not the server total for the set',
    ).toBe('7')

    // The archived row is retained by the server, but the default active projection does
    // not offer it as a live holiday.
    expect(screen.queryByText(displayed(ESTIMATED_FITR_DATE))).toBeNull()

    // And it is not offered for recognition: a client cannot be asked to bill a day that is
    // no longer a holiday.
    expect(
      dataRows(matrixCard()),
      'the recognition matrix is offering a row for an archived holiday',
    ).toHaveLength(7)
  })

  it('derives the calendar’s confirmation badge from its active blocks', async () => {
    await mountAndWait()

    // «أنا ما حدّدت العطل بالسنة» (third meeting §9). 2026 has two active blocks — the king's
    // birthday (confirmed) and the six-day Eid run (unconfirmed) — so the DERIVED status is
    // `partial`, never stored. A calendar presented as settled is one nobody will ever ask
    // the customer about, and every number downstream of it is provisional.
    expect(pageText(), 'a partly-confirmed year is not being shown as such').toMatch(
      /تقويم مؤكد جزئياً/,
    )
    expect(pageText(), 'the block counts beside the badge are missing').toMatch(/1\/2 كتلة/)

    // The control: 2027 IS fully confirmed, and the same screen must NOT say partial. A badge
    // painted unconditionally would pass the assertion above and teach the operator to
    // ignore it.
    fireEvent.change(yearSelect(), { target: { value: String(CONFIRMED_YEAR) } })
    await waitFor(() => expect(rowFor(listCard(), '2027-01-01')).toBeTruthy())
    expect(pageText()).toMatch(/تقويم مؤكد/)
    expect(
      screen.queryAllByText(/تقويم مؤكد جزئياً/),
      'a fully confirmed calendar is being shown as partly confirmed',
    ).toHaveLength(0)

    // And an empty year is unconfirmed rather than confirmed-by-vacuity.
    fireEvent.change(yearSelect(), { target: { value: String(EMPTY_YEAR) } })
    await waitFor(() => expect(pageText()).toMatch(/تقويم غير مؤكد/))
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
    const third = screen.getByTestId(TESTIDS.a8.publicHolidayDay(EID_BLOCK[2]))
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
    const single = within(screen.getByTestId(TESTIDS.a8.publicHolidayDay(KING_BIRTHDAY_DATE))).getByRole('tooltip', { hidden: true })
    expect(squash(single.textContent)).toContain(KING_BIRTHDAY_NAME)
    expect(squash(single.textContent)).not.toMatch(/اليوم\s*\d+\s*من/)
    expect(screen.queryByTestId(TESTIDS.a8.publicHolidayDay(ESTIMATED_FITR_DATE))).toBeNull()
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

  it('flags the unconfirmed BLOCKS, and only those', async () => {
    await mountAndWait()

    // The flag lives on the BLOCK (migration 0610): every member of the six-day Eid run
    // carries the same `confirmed_at` (null here), and the king's birthday is the one 2026
    // block the customer has confirmed. A per-ROW flag that could differ inside a block
    // would let a six-day holiday be half-confirmed, which the contract forbids. The
    // archived estimate is hidden by the default active projection.
    const flagged = dataRows(listCard()).filter((row) => /غير مؤكدة/.test(row.textContent ?? ''))
    expect(
      flagged,
      'the unconfirmed flag is not coming from the block — six visible days carry it',
    ).toHaveLength(6)

    const king = squash(rowFor(listCard(), KING_BIRTHDAY_DATE).textContent)
    expect(king, 'the one confirmed block of 2026 is being shown as unconfirmed').not.toMatch(
      /غير مؤكدة/,
    )
    expect(king, 'the confirmed row does not say who confirmed it and when').toMatch(/أكّدها/)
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
        columnIndex(card, contract.contract_number ?? contract.valid_from)
      ]
      const client = CLIENT_ROWS.find((candidate) => candidate.id === contract.client_id)
      expect(
        squash(header?.textContent),
        `the ${contract.contract_number} column does not say whose contract it is`,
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
    // `billing_treatment` is HOW a RECOGNISED holiday is billed. Golden does not recognise
    // the block, so there is nothing to choose: the select is not offered, and the cell says
    // so instead of showing «تحتسب كيوم عمل» as if somebody had picked it.
    expect(golden.querySelector('select'), 'a treatment select on an unrecognised cell').toBeNull()
    expect(squash(golden.textContent)).toContain('غير معترف')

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

  it('offers the treatment select only where the client recognises the day', async () => {
    await mountAndWait()

    // Maint recognises the block → its select is there; Golden does not → nothing to choose.
    expect(matrixCell(EID_BLOCK[0], MAINT_CODE).querySelector('select')).not.toBeNull()
    expect(matrixCell(EID_BLOCK[0], GOLDEN_CODE).querySelector('select')).toBeNull()

    // Ticking Golden posts `recognised: true` with the treatment it already held (the column
    // is NOT NULL, nothing is invented), and once the server agrees the select appears.
    fireEvent.click(requiredCheckbox(matrixCell(EID_BLOCK[0], GOLDEN_CODE), 'the matrix is editable'))
    const [put] = await waitFor(() => {
      const requests = callsTo('PUT', /\/recognition$/)
      if (requests.length === 0) throw new Error('ticking recognition sent nothing')
      return requests
    })
    const sent = (put?.body?.['recognitions'] ?? []) as HolidayRow['recognitions']
    expect(sent[0]?.recognised).toBe(true)
    expect(sent[0]?.billing_treatment).toBe('as_worked')
    await waitFor(() =>
      expect(
        matrixCell(EID_BLOCK[0], GOLDEN_CODE).querySelector('select'),
        'the client now recognises the day and still cannot say how it is billed',
      ).not.toBeNull(),
    )
  })

  it('shows a renewed contract ONCE, and each cell follows the version live on the holiday’s date', async () => {
    // A-1 never edits a started contract: a renewal is a NEW ROW with the same
    // `(client_id, code)`, linked by `supersedes_commercial_contract_id` (0101). Recognition
    // is keyed on the ROW, so a client with two versions used to get two columns — and a
    // cell on the wrong one. Here النور's CNT-2026-052 runs 2026-01-01 → 2026-05-28 as v1
    // and 2026-05-28 → open as v2, so the six-day Eid block straddles the boundary.
    const NOOR_ID = '01JCLIENT000000000000NOOR'
    const NOOR_CODE = 'CNT-2026-052'
    const NOOR_V1 = '01JCONTRACT00000000NOOR001'
    const NOOR_V2 = '01JCONTRACT00000000NOOR002'
    const noor: ClientRow = { ...MAINT, id: NOOR_ID, code: 'CL-52', name_ar: 'شركة النور للصناعات الكيماوية', name_en: 'Al Noor Chemicals' }
    const v1: CommercialContractRow = { ...MAINT_CONTRACT, id: NOOR_V1, client_id: NOOR_ID, series_id: 'SERIES-NOOR', contract_number: NOOR_CODE, valid_from: '2026-02-01', valid_to: '2026-05-28' }
    const v2: CommercialContractRow = { ...v1, id: NOOR_V2, valid_from: '2026-05-28', valid_to: null, supersedes_commercial_contract_id: NOOR_V1 }
    serveSeededState()
    serve('GET', /^\/api\/clients$/, { body: listOf([...CLIENT_ROWS, noor]) })
    serve('GET', /^\/api\/clients\/([^/]+)\/commercial-contracts$/, (_req, match) => ({
      body: listOf(match[1] === NOOR_ID ? [v2, v1] : (CONTRACTS_BY_CLIENT[match[1] ?? ''] ?? [])),
    }))
    mount()
    await waitFor(() => rowFor(matrixCard(), EID_BLOCK[0]))
    await waitFor(() => expect(columnIndex(matrixCard(), NOOR_CODE)).toBeGreaterThan(0))

    // ONE column for the two rows, and the header says there are two versions.
    const headers = Array.from(matrixCard().querySelectorAll('th')).filter((th) => (th.textContent ?? '').includes(NOOR_CODE))
    expect(headers, 'a renewed contract is shown once per version row').toHaveLength(1)
    expect(squash(headers[0]?.textContent)).toMatch(/2 إصدارات/)

    // King's birthday (30 Jan) is before v1 started: no contract that day, nothing to answer.
    const before = matrixCell(KING_BIRTHDAY_DATE, NOOR_CODE)
    expect(checkboxIn(before), 'a box is offered for a day the client had no contract').toBeNull()
    expect(squash(before.textContent)).toBe('—')

    // 25 May is v1's; 28 May is v2's (half-open: v1 ends the day v2 begins). Ticking each
    // writes against ITS version — the row recognition is keyed on.
    fireEvent.click(requiredCheckbox(matrixCell(EID_BLOCK[0], NOOR_CODE), 'the cell inside v1 has no box'))
    let puts = await waitFor(() => {
      const requests = callsTo('PUT', /\/recognition$/)
      if (requests.length < 1) throw new Error('ticking the v1 cell sent nothing')
      return requests
    })
    expect((puts[0]?.body?.['recognitions'] as HolidayRow['recognitions'])[0]?.commercial_contract_id).toBe(NOOR_V1)

    fireEvent.click(requiredCheckbox(matrixCell(EID_BLOCK[3], NOOR_CODE), 'the cell inside v2 has no box'))
    puts = await waitFor(() => {
      const requests = callsTo('PUT', /\/recognition$/)
      if (requests.length < 2) throw new Error('ticking the v2 cell sent nothing')
      return requests
    })
    expect((puts[1]?.body?.['recognitions'] as HolidayRow['recognitions'])[0]?.commercial_contract_id).toBe(NOOR_V2)
  })

  it('distinguishes overlapping parallel series with the same contract number in the headers', async () => {
    const parallel: CommercialContractRow = {
      ...MAINT_CONTRACT,
      id: '01JCONTRACT000000MAINTPAR',
      series_id: 'SERIES-MAINT-PARALLEL',
      supersedes_commercial_contract_id: null,
    }
    serveSeededState({
      ...CONTRACTS_BY_CLIENT,
      [MAINT_ID]: [MAINT_CONTRACT, parallel],
    })
    mount()
    await waitFor(() => rowFor(matrixCard(), EID_BLOCK[0]))

    const matchingHeaders = Array.from(matrixCard().querySelectorAll('th')).filter((header) =>
      (header.textContent ?? '').includes(MAINT_CODE),
    )
    expect(matchingHeaders, 'parallel series remain separate columns').toHaveLength(2)
    expect(
      matchingHeaders.every((header) => (header.textContent ?? '').includes(displayed('2026-01-01'))),
      'both duplicate labels include their periods so the operator can tell the contracts apart',
    ).toBe(true)
  })

  it('records a FIRST answer on a cell that has no row yet — ticking writes recognised, billed as a holiday', async () => {
    await mountAndWait()

    // The silent contract's cell is «غير محدد» and USED to be dead: the matrix could flip an
    // existing answer but never record the first one, so a contract with no rows — and a
    // client with no staff on the date, whose cells were plain «—» — had no way in at all.
    const silent = matrixCell(EID_BLOCK[0], SILENT_CODE)
    expect(squash(silent.textContent)).toMatch(/غير محدد/)
    const box = requiredCheckbox(silent, 'an unanswered cell offers no way to answer')
    expect(box.checked, 'an unanswered cell is drawn as an answer').toBe(false)
    expect(silent.querySelector('select'), 'a treatment select before there is anything to bill').toBeNull()

    fireEvent.click(box)
    const [put] = await waitFor(() => {
      const requests = callsTo('PUT', /\/recognition$/)
      if (requests.length === 0) throw new Error('the first answer sent nothing')
      return requests
    })
    const sent = (put?.body?.['recognitions'] ?? []) as HolidayRow['recognitions']
    expect(sent).toEqual([
      { commercial_contract_id: SILENT_CONTRACT_ID, recognised: true, billing_treatment: 'as_holiday' },
    ])
    // Once the server holds the row the gap is gone: no «غير محدد», the select appears.
    await waitFor(() => {
      const cell = matrixCell(EID_BLOCK[0], SILENT_CODE)
      expect(squash(cell.textContent)).not.toMatch(/غير محدد/)
      expect(cell.querySelector('select')).not.toBeNull()
    })
  })

  it('sends the billing treatment as the API enum, never as its Arabic label', async () => {
    await mountAndWait()

    // Maint's cell: the treatment select exists only where the client recognises the day.
    chooseOption(treatmentSelect(matrixCell(EID_BLOCK[0], MAINT_CODE)), TREATMENT_LABELS.not_billed)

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
    expect(sent[0]?.billing_treatment, 'the treatment did not reach the server as `not_billed`').toBe(
      'not_billed',
    )
    expect(
      sent[0]?.recognised,
      'changing how a recognised day is billed silently changed whether it is recognised',
    ).toBe(true)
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
    await mountAndWait(`${A8.path}?archived=all`)

    fireEvent.click(
      rowAction(
        rowFor(listCard(), KING_BIRTHDAY_DATE),
        /أرشفة/,
        'PD-86 gives A-8 the only route out of a holiday entered in error',
      ),
    )
    // Archival now passes through the impact warning (a paid month is locked); the primary
    // act is the dialog's «أرشفة», disabled until the impact has loaded. The dialog first
    // says what archival does — reverts the date's pattern days, keeps the row, and
    // unarchive is the only way back.
    const archiveDialog = openDialog()
    expect(squash(archiveDialog.textContent)).toMatch(/ماذا يحدث عند أرشفة/)
    expect(squash(archiveDialog.textContent)).toMatch(/يعود كل يوم «عطلة رسمية» في أنماط العمل الفعّالة إلى يوم «عمل»/)
    expect(squash(archiveDialog.textContent)).toMatch(/الطريقة الوحيدة للتراجع هي «إلغاء الأرشفة»/)
    expect(squash(archiveDialog.textContent)).toMatch(/لا تتغيّر تلقائياً/)
    await confirmImpact(/أرشفة/)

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
    // subquery excludes archived rows. The explicit `archived=all` projection keeps the
    // historical row visible while the recognition matrix remains live-only.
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

describe('an archived holiday has a way back', () => {
  it('unarchives through POST /holidays/{id}/unarchive, warned first, and the row returns live', async () => {
    // `holiday_one_per_date` is not partial, so an archived date cannot be re-created — the
    // restore is the only way back, and it re-converts the date's pattern days, so it is
    // warned (and locked by paid payroll) exactly like a create.
    await mountAndWait(`${A8.path}?archived=all`)

    const archivedRow = rowFor(listCard(), ESTIMATED_FITR_DATE)
    expect(squash(archivedRow.textContent)).toMatch(/مؤرشفة/)
    expect(
      within(archivedRow).queryAllByRole('button', { name: /^أرشفة$/ }),
      'an archived row still offers «أرشفة»',
    ).toHaveLength(0)
    fireEvent.click(rowAction(archivedRow, /إلغاء الأرشفة/, 'an archived holiday has no way back'))

    const dialog = openDialog()
    expect(squash(dialog.textContent)).toMatch(/إلغاء أرشفة العطلة/)
    // Restoring re-converts the date and is locked like a create — the dialog says so.
    expect(squash(dialog.textContent)).toMatch(/ماذا يحدث عند إلغاء الأرشفة/)
    expect(squash(dialog.textContent)).toMatch(/يتحوّل كل يوم «عمل» في أنماط العمل الفعّالة إلى «عطلة رسمية»/)
    expect(squash(dialog.textContent)).toMatch(/تُرفض إن كان في الشهر رواتب مدفوعة/)
    await waitFor(() =>
      expect(callsTo('GET', /^\/api\/holidays\/[^/]+\/impact$/).length, 'the restore did not ask what it would touch').toBeGreaterThan(0),
    )
    await confirmImpact(/إلغاء الأرشفة/)

    const [restore] = await waitFor(() => {
      const posts = callsTo('POST', /\/unarchive$/)
      if (posts.length === 0) throw new Error('the restore control sent nothing')
      return posts
    })
    expect(restore?.path).toBe(`/api/holidays/${HOL_FITR_ID}/unarchive`)
    expect(idempotencyKeyOf(restore!)).toBeTruthy()
    expect(callsTo('DELETE', /.*/), 'INV-10: nothing is deleted, in either direction').toHaveLength(0)

    // Back on the active list, without the «مؤرشفة» badge.
    await waitFor(() => {
      const live = holidays.find((holiday) => holiday.id === HOL_FITR_ID)
      expect(live?.archived_at, 'the stub did not restore the row').toBeNull()
    })
  })

  it('refuses the restore on screen when the date’s month is already paid', async () => {
    await mountAndWait(`${A8.path}?archived=all`)
    serve('GET', /^\/api\/holidays\/([^/]+)\/impact$/, {
      body: impactFixture({ tier: 'payroll_paid', paid_payslip_count: 4, paid_period_refs: ['2026-03'], locked: true }),
    })

    fireEvent.click(rowAction(rowFor(listCard(), ESTIMATED_FITR_DATE), /إلغاء الأرشفة/, 'no way back'))
    const dialog = openDialog()
    await waitFor(() => expect(squash(dialog.textContent)).toMatch(/مقفلة برواتب مدفوعة/))
    const primary = within(dialog).getByRole('button', { name: /إلغاء الأرشفة/ }) as HTMLButtonElement
    expect(primary.disabled, 'a restore into a paid month is offered').toBe(true)
    expect(callsTo('POST', /\/unarchive$/)).toHaveLength(0)
  })
})

describe('what the customer finally answers is entered as rows', () => {
  it('creates a four-day block as four rows sharing one id, each with its own key', async () => {
    await mountAndWait()

    fireEvent.click(actionButton(/عطلة جديدة/, 'spec §5 gives A-8 holiday CRUD with block and length'))
    const form = openDialog()
    fireEvent.change(fieldControl(/التاريخ/, form), { target: { value: CORRECTED_FITR[0] } })
    fireEvent.change(fieldControl(/الاسم/, form), { target: { value: CORRECTED_FITR_NAME } })
    fireEvent.change(fieldControl(/عدد الأيام/, form), { target: { value: '4' } })
    // The form asks the server what the four dates would touch before it lets «حفظ» go.
    const save = within(form).getByRole('button', { name: /حفظ/ }) as HTMLButtonElement
    await waitFor(() => expect(save.disabled, 'the pre-check never came back').toBe(false))
    const preCheck = callsTo('GET', /^\/api\/holidays\/impact$/).at(-1)
    expect(preCheck?.query.get('calendar_id')).toBe(CAL_2026_ID)
    expect(preCheck?.query.get('dates')?.split(',')).toEqual([...CORRECTED_FITR])
    fireEvent.click(save)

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
    // The calendar has no confirmation flag of its own: its status is DERIVED from its
    // blocks, so the create body is `{ year }` and nothing else.
    expect(
      Object.keys(post?.body ?? {}),
      'the new-calendar payload carries a flag the contract no longer has',
    ).toEqual(['year'])
    expect(
      (form.querySelectorAll('input[type="checkbox"]')).length,
      'the new-calendar dialog still offers a confirmation checkbox',
    ).toBe(0)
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

// ── confirmation is per block, by explicit act (A-8 redesign, migration 0610) ─
//
// A BLOCK — the rows sharing a `block_id`, or the single row whose `block_id` is null — is
// confirmed or unconfirmed as ONE unit by an explicit act. The calendar's status is DERIVED
// from its active blocks; nothing here is a per-row toggle, and nothing confirms implicitly.
// The screen sends one representative id per block and lets the server expand it. Every case
// below asserts the exact request (method, path, body) through the fetch stub and the state
// the stub's reply re-renders — because the failure mode this guards is a screen that looks
// confirmed while the server still holds the old value.

describe('confirmation is per block, by explicit act', () => {
  it('confirms one unconfirmed single day with an explicit POST /holidays/confirm', async () => {
    await mountAfter(() => {
      // A single-day block (`block_id` null) nobody has confirmed yet.
      holidays = holidays.map((holiday) =>
        holiday.id === HOL_KING_ID
          ? { ...holiday, confirmed_at: null, confirmed_by: null, confirmed_by_display_name: null }
          : holiday,
      )
    })

    const row = rowFor(listCard(), KING_BIRTHDAY_DATE)
    expect(squash(row.textContent), 'the day was not unconfirmed to begin with').toMatch(/غير مؤكدة/)

    fireEvent.click(rowAction(row, /تأكيد العطلة/, 'confirmation is one block at a time'))

    const [post] = await waitFor(() => {
      const requests = callsTo('POST', /^\/api\/holidays\/confirm$/)
      if (requests.length === 0) throw new Error('the confirm control sent nothing')
      return requests
    })
    // The body names the row the operator acted on; the server expands it to its whole block.
    expect(post?.body).toEqual({ holiday_ids: [HOL_KING_ID] })
    expect(idempotencyKeyOf(post!), 'confirmation went out without an Idempotency-Key').toBeTruthy()

    // The list is re-read and shows the server's new state, audit line included.
    await waitFor(() =>
      expect(
        squash(rowFor(listCard(), KING_BIRTHDAY_DATE).textContent),
        'the confirmed row still shows as unconfirmed',
      ).not.toMatch(/غير مؤكدة/),
    )
    expect(squash(rowFor(listCard(), KING_BIRTHDAY_DATE).textContent)).toContain(CONFIRMED_BY_NAME)
  })

  it('confirms two selected blocks in ONE request, one id per block', async () => {
    await mountAndWait()

    fireEvent.click(selectCheckbox(rowFor(listCard(), EID_BLOCK[2]), BLOCK_NAME))
    fireEvent.click(selectCheckbox(rowFor(listCard(), KING_BIRTHDAY_DATE), KING_BIRTHDAY_NAME))

    const confirmButton = screen.getByRole('button', { name: /تأكيد المحدد/ })
    expect(squash(confirmButton.textContent), 'the selected count is not shown').toContain('(2)')
    fireEvent.click(confirmButton)

    const [post] = await waitFor(() => {
      const requests = callsTo('POST', /^\/api\/holidays\/confirm$/)
      if (requests.length === 0) throw new Error('«تأكيد المحدد» sent nothing')
      return requests
    })
    // ONE request and exactly two ids — one representative per block, and the FIRST active
    // day of the block (day 3 of six ticks the block; the server expands the same day 1 id).
    expect(callsTo('POST', /^\/api\/holidays\/confirm$/)).toHaveLength(1)
    expect(post?.body).toEqual({ holiday_ids: [HOL_KING_ID, holidayIdOf(EID_BLOCK[0])] })

    // A successful bulk act clears the selection.
    await waitFor(() =>
      expect(
        squash(screen.getByRole('button', { name: /تأكيد المحدد/ }).textContent),
        'the selection survived the bulk act',
      ).toContain('(0)'),
    )
  })

  it('renders the calendar confirmation status and creates with { year } only', async () => {
    await mountAfter(() => {
      calendars = calendars.map((calendar) =>
        calendar.id === CAL_2026_ID
          ? { ...calendar, confirmation_status: 'partial', block_count: 3, confirmed_block_count: 1 }
          : calendar,
      )
    })

    // `partial` is DERIVED from the active blocks — 1 of 3 confirmed — and the counts ride
    // beside the badge, not in the checked state of any control.
    expect(pageText()).toMatch(/تقويم مؤكد جزئياً/)
    expect(pageText()).toMatch(/1\/3 كتلة/)

    fireEvent.change(yearSelect(), { target: { value: String(CONFIRMED_YEAR) } })
    await waitFor(() => expect(pageText()).toMatch(/تقويم مؤكد/))
    expect(screen.queryAllByText(/تقويم مؤكد جزئياً/)).toHaveLength(0)

    fireEvent.change(yearSelect(), { target: { value: String(EMPTY_YEAR) } })
    await waitFor(() => expect(pageText()).toMatch(/تقويم غير مؤكد/))

    fireEvent.click(actionButton(/تقويم سنة جديدة/, 'spec §5 gives A-8 a calendar per year'))
    const form = openDialog()
    expect(
      form.querySelectorAll('input[type="checkbox"]').length,
      'the new-calendar dialog still offers a confirmation checkbox',
    ).toBe(0)
    fireEvent.change(fieldControl(/السنة/, form), { target: { value: String(NEW_YEAR) } })
    fireEvent.click(within(form).getByRole('button', { name: /حفظ/ }))
    const [post] = await waitFor(() => {
      const requests = callsTo('POST', /^\/api\/holiday-calendars$/)
      if (requests.length === 0) throw new Error('the new-calendar form sent nothing')
      return requests
    })
    expect(post?.body).toEqual({ year: NEW_YEAR })
  })

  it('warns with the block impact before unconfirming, then unconfirms', async () => {
    serveSeededState()
    serve('GET', /^\/api\/holidays\/([^/]+)\/impact$/, {
      body: impactFixture({
        tier: 'rosters',
        affected_pattern_count: 5,
        affected_contract_count: 3,
      }),
    })
    mount()
    await waitFor(() => rowFor(listCard(), KING_BIRTHDAY_DATE))

    fireEvent.click(
      rowAction(rowFor(listCard(), KING_BIRTHDAY_DATE), /إلغاء التأكيد/, 'the reverse act warns first'),
    )
    const dialog = openDialog()
    await waitFor(() =>
      expect(
        callsTo('GET', /^\/api\/holidays\/[^/]+\/impact$/).length,
        'the impact dialog never asked the server what the block affects',
      ).toBeGreaterThan(0),
    )
    await waitFor(() => expect(squash(dialog.textContent)).toMatch(/حوّلت أيام أنماط/))
    expect(squash(dialog.textContent)).toMatch(/تنبيه أثر/)
    // The dialog says what the act DOES before the counts: unconfirming is governance only.
    expect(squash(dialog.textContent)).toMatch(/ماذا يحدث عند إلغاء التأكيد/)
    expect(squash(dialog.textContent)).toMatch(/التأكيد إقرار فقط/)
    expect(squash(dialog.textContent)).toMatch(/5 نمط، 3 عقد/)
    // `rosters` is warned about in amber, never locked.
    expect(
      dialog.querySelector('.bg-amber-50'),
      'the rosters impact is not shown in an amber callout',
    ).toBeTruthy()

    const primary = within(dialog).getByRole('button', { name: /إلغاء التأكيد/ })
    expect((primary as HTMLButtonElement).disabled, 'the warned act is offered without a click').toBe(
      false,
    )
    fireEvent.click(primary)

    const [post] = await waitFor(() => {
      const requests = callsTo('POST', /^\/api\/holidays\/unconfirm$/)
      if (requests.length === 0) throw new Error('the unconfirm act sent nothing')
      return requests
    })
    expect(post?.body).toEqual({ holiday_ids: [HOL_KING_ID] })
    await waitFor(() =>
      expect(squash(rowFor(listCard(), KING_BIRTHDAY_DATE).textContent)).toMatch(/غير مؤكدة/),
    )
  })

  it('locks a block behind paid payroll and refuses to unconfirm it', async () => {
    serveSeededState()
    serve('GET', /^\/api\/holidays\/([^/]+)\/impact$/, {
      body: impactFixture({
        tier: 'payroll_paid',
        locked: true,
        paid_payslip_count: 12,
        paid_period_refs: ['2026-05'],
      }),
    })
    mount()
    await waitFor(() => rowFor(listCard(), KING_BIRTHDAY_DATE))

    fireEvent.click(
      rowAction(rowFor(listCard(), KING_BIRTHDAY_DATE), /إلغاء التأكيد/, 'the reverse act warns first'),
    )
    const dialog = openDialog()
    await waitFor(() => expect(squash(dialog.textContent)).toMatch(/مقفلة برواتب مدفوعة/))
    expect(squash(dialog.textContent)).toMatch(/بعد الدفع المسار هو الفروقات/)
    expect(
      dialog.querySelector('.bg-red-50'),
      'the lock is not shown in a red callout',
    ).toBeTruthy()

    const primary = within(dialog).getByRole('button', { name: /إلغاء التأكيد/ })
    expect((primary as HTMLButtonElement).disabled, 'an act is offered on a paid block').toBe(true)
    // Nothing was sent: the disabled button is the whole refusal.
    expect(callsTo('POST', /^\/api\/holidays\/unconfirm$/), 'a locked block was unconfirmed').toHaveLength(0)
  })

  it('shows the server’s 409 HolidayInPaidPayroll and the months it names', async () => {
    serveSeededState()
    serve('GET', /^\/api\/holidays\/([^/]+)\/impact$/, { body: impactFixture({ tier: 'none' }) })
    serve('POST', /^\/api\/holidays\/unconfirm$/, {
      status: 409,
      body: {
        code: 'HolidayInPaidPayroll',
        message_ar: 'العطلة داخلة في رواتب مدفوعة',
        message_en: 'the block is locked behind paid payroll',
        details: { paid_period_refs: ['2026-05'] },
        trace_id: '01JTRACE00000000000000409',
      },
    })
    mount()
    await waitFor(() => rowFor(listCard(), KING_BIRTHDAY_DATE))

    fireEvent.click(
      rowAction(rowFor(listCard(), KING_BIRTHDAY_DATE), /إلغاء التأكيد/, 'the reverse act warns first'),
    )
    await confirmImpact(/إلغاء التأكيد/)

    await waitFor(() =>
      expect(
        pageText(),
        'the server refused the unconfirm and the user was not told why',
      ).toMatch(/العطلة داخلة في رواتب مدفوعة/),
    )
    expect(pageText(), 'the refusal does not name the paid month').toMatch(/2026-05/)
  })

  it('refuses to create a holiday inside a paid month — on screen, before any POST', async () => {
    await mountAndWait()
    serve('GET', /^\/api\/holidays\/impact$/, (req) => ({
      body: impactFixture({
        dates: (req.query.get('dates') ?? '').split(',').filter(Boolean),
        tier: 'payroll_paid',
        affected_pattern_count: 2,
        affected_contract_count: 9,
        paid_payslip_count: 9,
        paid_period_refs: ['2026-05'],
        locked: true,
      }),
    }))

    fireEvent.click(actionButton(/عطلة جديدة/, 'the create action is gone'))
    const form = openDialog()
    fireEvent.change(fieldControl(/التاريخ/, form), { target: { value: '2026-05-27' } })
    fireEvent.change(fieldControl(/الاسم/, form), { target: { value: 'عطلة في شهر مدفوع' } })
    fireEvent.change(fieldControl(/عدد الأيام/, form), { target: { value: '2' } })

    await waitFor(() =>
      expect(squash(form.textContent), 'the paid-month lock is not shown on the form').toMatch(
        /مقفلة برواتب مدفوعة/,
      ),
    )
    expect(squash(form.textContent)).toMatch(/بعد الدفع المسار هو الفروقات/)
    expect(squash(form.textContent)).toMatch(/2026-05/)
    const save = within(form).getByRole('button', { name: /حفظ/ }) as HTMLButtonElement
    expect(save.disabled, 'a locked block can still be saved').toBe(true)
    fireEvent.click(save)
    expect(callsTo('POST', /^\/api\/holidays$/), 'a POST went out for a paid month').toHaveLength(0)
  })

  it('shows the server’s 409 HolidayInPaidPayroll on the create form when the pre-check was stale', async () => {
    await mountAndWait()
    serve('POST', /^\/api\/holidays$/, {
      status: 409,
      body: {
        code: 'HolidayInPaidPayroll',
        message_ar: 'العطلة دخلت في رواتب مدفوعة',
        message_en: 'the date falls in paid payroll',
        details: { paid_period_refs: ['2026-05'] },
        trace_id: '01JTRACE00000000000000410',
      },
    })

    fireEvent.click(actionButton(/عطلة جديدة/, 'the create action is gone'))
    const form = openDialog()
    fireEvent.change(fieldControl(/التاريخ/, form), { target: { value: '2026-05-27' } })
    fireEvent.change(fieldControl(/الاسم/, form), { target: { value: 'عطلة متأخرة' } })
    const save = within(form).getByRole('button', { name: /حفظ/ }) as HTMLButtonElement
    await waitFor(() => expect(save.disabled).toBe(false))
    fireEvent.click(save)

    await waitFor(() =>
      expect(squash(form.textContent), 'the server refused and the form said nothing').toMatch(
        /العطلة دخلت في رواتب مدفوعة/,
      ),
    )
    expect(squash(form.textContent), 'the refusal does not name the paid month').toMatch(/الأشهر: 2026-05/)
  })

  it('treats a six-day block as one unit, whichever day is acted on', async () => {
    await mountAndWait()

    // Ticking day 3 ticks the whole block: six checkboxes, one block key.
    fireEvent.click(selectCheckbox(rowFor(listCard(), EID_BLOCK[2]), BLOCK_NAME))
    for (const date of EID_BLOCK) {
      expect(
        selectCheckbox(rowFor(listCard(), date), BLOCK_NAME).checked,
        `${date} is not ticked along with its block`,
      ).toBe(true)
    }

    // Acting on day 6 sends DAY 6's id; the server expands it and the reply confirms all six.
    fireEvent.click(
      rowAction(
        rowFor(listCard(), EID_BLOCK[5]),
        /تأكيد العطلة/,
        'the block is the unit of confirmation',
      ),
    )
    const [post] = await waitFor(() => {
      const requests = callsTo('POST', /^\/api\/holidays\/confirm$/)
      if (requests.length === 0) throw new Error('the block did not confirm')
      return requests
    })
    expect(post?.body).toEqual({ holiday_ids: [holidayIdOf(EID_BLOCK[5])] })
    for (const date of EID_BLOCK) {
      await waitFor(() =>
        expect(
          squash(rowFor(listCard(), date).textContent),
          `${date} did not follow its block into confirmation`,
        ).not.toMatch(/غير مؤكدة/),
      )
    }
  })

  it('shows who confirmed the block and when, falling back to the account id', async () => {
    await mountAfter(() => {
      holidays = holidays.map((holiday) =>
        holiday.block_id === BLOCK_ID
          ? {
              ...holiday,
              confirmed_at: '2026-05-31T07:00:00.000Z',
              confirmed_by: '01JUSER0000000000000042',
              confirmed_by_display_name: null,
            }
          : holiday,
      )
    })

    // The display name when the read carries one …
    expect(squash(rowFor(listCard(), KING_BIRTHDAY_DATE).textContent)).toContain(CONFIRMED_BY_NAME)
    // … the account id when it does not.
    const blockRow = squash(rowFor(listCard(), EID_BLOCK[0]).textContent)
    expect(blockRow).toContain('01JUSER0000000000000042')
    expect(blockRow).toContain(displayed('2026-05-31'))
  })
})
