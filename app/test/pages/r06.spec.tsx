import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TRANSITION_DAY_RULES } from '@tajwal/contracts'
import type {
  DepartmentRow,
  EmploymentContractRow,
  FlipEventRow,
  FlipHoursDelta,
  FlipPayImpact,
  FlipPreviewReport,
  PatternRow,
  PersonRow,
  SiteRow,
  TransitionDayPreview,
} from '@tajwal/contracts'
import R06Flip from '../../src/pages/roster/R06Flip'
import { SCREENS, type ScreenDef } from '../../src/nav/screens'

/**
 * R-6 «قلب الروستر (Flip)» against the real API (phase-2 spec §2.3, §4 and §5; gate.md §3.6).
 *
 * The screen is one idea: **a flip is previewed before it is confirmed, and the confirm
 * carries the preview it was based on.** «قلب الروستر يجب أن يصبح حدثاً غير حدث» — it
 * becomes a non-event by being shown in full first. س6 is the open question this screen
 * ships against (third meeting §5.6, «وين بوقفه ووين بخليه؟»): the preview must state the
 * EXACT cut-over moment — the date and the handover time — before confirm is possible, and
 * `POST /flips` then posts nothing but `{preview_id, reason}`, so what is applied is the
 * picture the actor saw and not a recomputation of a world that has moved (PD-40).
 *
 * This file automates gate.md §3 check 6 verbatim — *"on a tablet viewport (≥ 44 px
 * targets): flip that employee from A1 to A2 effective next Sunday; the preview shows the
 * cut-over `Sunday hh:mm`, the transition row `6 + 6`, المطلوب before/after for the month,
 * `roster_hours` before/after, the indicative pay delta marked «تقديري», and an empty
 * re-open list with its note; confirm"* — plus the three refusals `flip.ts` names as part of
 * the contract: `409 BackdatedFlip`, `409 PreviewStale`, `403 PermissionDenied`.
 *
 * The screen is approved UI (PD-6): it is wired in place, never rewritten. Today it reads
 * `SITES`, `PATTERNS`, `CYCLES`, `ASSIGNMENTS`, `HOLIDAYS_2026` and `employeesByDept` from
 * `src/data` and WALKS THE ROSTER IN THE BROWSER — `walkPattern()` counts twelve-hour days
 * off a `CYCLE_DAY_HOURS` map, `transitionHours()` returns a literal `6`, `reopenRows`
 * invents an approval station per employee with `seeded()`, and `confirmFlip()` mints
 * `FLIP-2026-NNN` from a random number and never leaves the tab. Every assertion below
 * fails against that, and that is the point: a preview computed in the browser is a
 * promise the server never made.
 *
 * Written red for the wiring lane; made green by `app/src/api/rostering.ts`
 * (`useFlipPreview`, `useConfirmFlip`, `useFlips`) + `R06Flip.tsx`.
 *
 * Five choices worth stating once — a01's, and they hold here:
 *
 *   `fetch` is stubbed with `vi.stubGlobal`, not msw. msw is not installed;
 *   `app/test/api-client.spec.ts` and the thirteen p1 page specs already share this
 *   pattern. Each reply is built INSIDE the mock so every call gets a fresh `Response`.
 *   One addition: routes carry an optional `when` predicate, because PREVIEW AND CONFIRM
 *   ARE THE SAME PATH AND VERB — `POST /api/flips`, told apart only by `?preview=true`
 *   (`flip.controller.ts`'s own header: "the router matches path and verb, never the query
 *   string"). A stub that dispatched on the path alone could not tell this screen's two
 *   actions apart either.
 *
 *   No `app/src/api/rostering.ts` is imported. That module does not exist yet — the wiring
 *   lane creates it — and importing it would break `pnpm typecheck`. So the PAGE is
 *   imported and `fetch` is stubbed underneath it.
 *
 *   Every payload is the shape the server really sends, taken from the landed code:
 *   `FlipPreviewReport`, `TransitionDayPreview`, `FlipHoursDelta`, `FlipPayImpact` and
 *   `FlipEventRow` are imported from `@tajwal/contracts` rather than retyped;
 *   `GET /api/flips` comes back in the `{rows, total_row_count, totals}` envelope
 *   `FlipController.list` builds (CONVENTIONS §4, INV-9) while `POST /api/flips` — both
 *   branches — answers with a BARE object, because `preview()` returns the report and
 *   `confirm()` returns the row; the 409s are `preview.ts`'s `BackdatedFlip` and
 *   `confirm.ts`'s `PreviewStale` envelopes verbatim, Arabic message included.
 *
 *   A reason IS asserted, on BOTH posts, and that is deliberate. `flipPreviewSchema.reason`
 *   is `reasonText` (min 3) and `confirmFlipSchema.reason` is a plain `z.string().max(1000)`
 *   whose absence comes back as `422 ReasonRequired` because `rostering.flip.confirm` is a
 *   sensitive permission (PD-44, PD-72). Both refusals are real, so both fields are
 *   asserted. What is NOT asserted is that the user is asked a SECOND time on confirm: the
 *   contract wants a reason on the wire, not a second dialogue, and a wiring that carries
 *   the preview's reason through satisfies it. `answerReasonPromptIfAsked()` answers one if
 *   the screen opens it, so either wiring passes.
 *
 *   The dates are computed from the clock. "Effective next Sunday" is the gate's own
 *   wording and `assertForwardOnly()` compares `effective_from` against `today()` in
 *   Asia/Amman, so a literal would stop meaning "next Sunday" the week after somebody reads
 *   it. The prototype is the argument: it hard-codes `TODAY = '2026-08-26'` and sets the
 *   date field's `min` from it — a client-side clock that has already rotted into the past.
 *
 * MONEY AND HOURS. Durations cross the wire as INTEGER SECONDS (`43200` is twelve hours)
 * and money as exact decimal STRINGS at the scale the server declared. Nothing here calls
 * `Number()` on either, and the money assertions are written so that a screen which parsed
 * and re-formatted the string FAILS: `-35.4220` is what the server sent, `-35.422` is what
 * `fmtMoney` produces after a `parseFloat`, and the two are told apart by `showsNumber`.
 *
 * New surface this file names — the prototype has none of it, so these ARE part of the
 * specification the wiring lane builds to:
 *
 *   The scope picker reads phase 1's own routes — `GET /api/sites`,
 *   `GET /api/sites/{site}/departments`, `GET /api/sites/{site}/departments/{dept}/contracts`
 *   — and the label may stay «شخص واحد», but what it POSTS is `scope_kind: 'contract'`,
 *   because a person may hold two employment contracts and every field of the report is
 *   keyed by `employment_contract_id`. The new-pattern picker reads
 *   `GET /api/patterns?site=&department=&period=` with `period` MANDATORY — BR-14 makes a
 *   pattern's identity `(code, scope, period)` and a query without one is
 *   `422 PatternScopeRequired`.
 *
 *   The transition-day control offers THE API'S THREE RULES and only those:
 *   `split_at_handover` («تقسيم عند لحظة التسليم»), `double_shift` («شفت مزدوج») and
 *   `enforced_rest` («راحة إجبارية»). The prototype's three — «تقسيم 6/6», «ساعات كاملة
 *   لليوم الداخل», «ساعات كاملة لليوم الخارج» — are a DIFFERENT set: two of them name a
 *   rule `TRANSITION_DAY_RULES` does not contain, and neither of the API's other two has a
 *   control at all. A select offering a value the endpoint cannot receive either 422s or
 *   silently sends something else.
 *
 *   The cut-over moment is one value: the weekday, the date and the handover time
 *   together. When `cutover_moment` is null — `enforced_rest` and `double_shift` stand on
 *   no handover — the screen shows NO time rather than midnight.
 *
 *   A pay impact whose `status` is `not_computed` renders «غير محتسب» beside the server's
 *   own `reason`, and NO amount. A delta of zero and a delta that could not be computed are
 *   structurally different answers, and a screen that renders the second as the first tells
 *   somebody a flip is free.
 *
 *   The re-open list states `reopen_source` verbatim — `NoApprovals` — beside a note that
 *   approvals arrive in «المرحلة الثالثة» and «المرحلة السادسة». An empty list alone reads
 *   as "nothing will re-open"; beside its source it reads as "nothing can be known yet",
 *   which is the true statement (`approval-reopen-source.ts` says so in its own words).
 *
 *   An `over_16h` transition day carries «يتجاوز 16 ساعة» (FR-ATT-9's alert, which phase 3
 *   raises and which must not block — the flip is a decision somebody with the authority
 *   made).
 *
 * ANTI-TAUTOLOGY. The renders-nothing guard is in «names the patterns by the codes the
 * server gave them»: `Page` always paints the screen title, so a component that threw and
 * rendered nothing fails there before it fails anywhere else. The two POSITIVE CONTROLS
 * are stated where they sit: «not computed» (a case that a screen hard-coding «غير محتسب»
 * passes) is paired with «an indicative delta that really is zero» (which that same screen
 * fails); and the empty re-open list (a case a hard-coded empty state passes) is paired
 * with «a non-empty list from another source» (which it fails). The double-shift case is
 * the third: a screen with «6 + 6» written into it passes the gate's own row and fails that
 * one.
 *
 * `GET /api/flips/{id}` is stubbed but not asserted — the confirm already answers with the
 * whole `FlipEventRow`, `preview_report` included, so a screen that shows what it just did
 * needs no second round trip. The route is there so a wiring that reaches for it is not
 * answered with a 501.
 */

function screenDef(id: string): ScreenDef {
  const found = SCREENS.find((entry) => entry.id === id)
  if (!found) throw new Error(`${id} is missing from the screen registry`)
  return found
}

const R6 = screenDef('R-6')

// ── dates ───────────────────────────────────────────────────────────────────
//
// `assertForwardOnly()` compares `effective_from` against `today()` in Asia/Amman, so
// "backdated" and "next Sunday" are positions relative to the clock, never literals.

const pad = (n: number) => String(n).padStart(2, '0')
const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

const NOW = new Date()
const TODAY = iso(NOW)
const YESTERDAY = iso(new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate() - 1))

/** The next Sunday STRICTLY after today — `getDay()` is 0 on Sunday. */
const NEXT_SUNDAY = (() => {
  const day = new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate())
  day.setDate(day.getDate() + (7 - day.getDay() || 7))
  return iso(day)
})()

/** The Sunday after that — the re-preview case moves the flip a week out. */
const SUNDAY_AFTER = iso(
  new Date(
    Number(NEXT_SUNDAY.slice(0, 4)),
    Number(NEXT_SUNDAY.slice(5, 7)) - 1,
    Number(NEXT_SUNDAY.slice(8, 10)) + 7,
  ),
)

/** `periodOf(effective_from)` — the month the flip lands in, the only one the preview computes. */
const PERIOD = NEXT_SUNDAY.slice(0, 7)

const PAST_FLIP_DATE = iso(new Date(NOW.getFullYear(), NOW.getMonth() - 1, 1))

/**
 * dd/MM/yyyy — what `fmtDate` renders. Written out here rather than imported from
 * `src/lib/format` so the expectation is stated independently of the formatter it checks.
 */
const displayed = (isoDate: string) => {
  const [year, month, day] = isoDate.split('-')
  return `${day}/${month}/${year}`
}

/** The Arabic months, as `MONTHS_AR` has them — restated for the same reason. */
const MONTHS_AR = [
  'كانون الثاني', 'شباط', 'آذار', 'نيسان', 'أيار', 'حزيران',
  'تموز', 'آب', 'أيلول', 'تشرين الأول', 'تشرين الثاني', 'كانون الأول',
]

/**
 * However the screen NAMES the month: `2026-09`, or «أيلول».
 *
 * `09/2026` is deliberately NOT one of the alternatives, and that is the difference between
 * an assertion and a decoration: every `dd/MM/yyyy` date on this screen ENDS in `MM/yyyy`,
 * so a pattern that admitted it would be answered by the cut-over date the case above
 * already requires — and an assertion that cannot fail is not one.
 */
const PERIOD_SHOWN = new RegExp([PERIOD, MONTHS_AR[Number(PERIOD.slice(5)) - 1]!].join('|'))

/** `lastDayOfMonth(period)` — what `insertSlice()` writes as a monthly slice's `period_end`. */
const LAST_DAY_OF_PERIOD = iso(
  new Date(Number(PERIOD.slice(0, 4)), Number(PERIOD.slice(5, 7)), 0),
)

// ── the fixture ─────────────────────────────────────────────────────────────

const LEGAL_ENTITY_ID = '01JLEGALENTITY000TAJWAL01'
const SITE_ID = '01JSITE00000000000JPMC001'
const DEPT_ID = '01JDEPT0000000000MINEA001'
const PERSON_ID = '01JPERSON00000000FLIP0001'
const CONTRACT_ID = '01JCONTRACT000000FLIP0001'
const PATTERN_A1_ID = '01JPATTERN000000000A10001'
const PATTERN_A2_ID = '01JPATTERN000000000A20001'
const PREVIEW_ID = '01JFLIPPREVIEW0000000001'
const PREVIEW_ID_2 = '01JFLIPPREVIEW0000000002'
const FLIP_EVENT_ID = '01JFLIPEVENT000000000001'
const PAST_FLIP_ID = '01JFLIPEVENT000000000000'
const ACTOR_ID = '01JUSER00000000000PM0001'
/**
 * A FULL sha256. `previewInputsHash()` is `createHash('sha256')…digest('hex')` — 64 hex
 * characters — and `PreviewStale`'s details carry two of them side by side, so a screen
 * that echoes, truncates or compares one must be handed the real length.
 */
const INPUTS_HASH = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'

const REASON = 'إعادة توزيع النوبات بطلب العميل — بدء التشغيل الليلي'
const PAST_FLIP_REASON = 'قلب سابق — دمج قسمَي الصيانة في نمط واحد'

/**
 * `pay-impact.ts`'s own `not_computed` reason for `NoRuleResolves`, byte for byte. The
 * reason is the ONLY thing that distinguishes «no pay_model rule matches this man» from
 * «two rules tied and the engine halted», and both are real refusals the rules engine
 * raises on purpose.
 */
const NOT_COMPUTED_REASON =
  'no pay_model rule resolves for this contract — the exact figure arrives in phase 5'

const hours = (h: number) => h * 3600

/**
 * The month the flip lands in, for one contract. FOUR DIFFERENT NUMBERS on purpose: a
 * screen that renders `roster_hours` under المطلوب's label, or renders one of them twice,
 * cannot make all four appear.
 *
 * And every numeral is out of the corpus rather than invented: 168 / 174 / 192 / 198 are
 * four of the six Phosphate A1 monthly totals the 403-day plan is required to regenerate
 * «exactly» — 168 / 174 / 186 / 192 / 198 / 204, PRD §9's phase-2 exit row and
 * `docs/phases/README.md` §2. What this fixture arranges is only the PAIRING: المطلوب falls
 * 174 → 168, and `roster_hours` stands twenty-four hours above each of them — two public
 * holidays inside the month on a twelve-hour pattern. That distance is the whole of
 * PRD-INV-22: `projection-ph-difference.spec.ts` holds A1's May 2026 at 198 h of
 * `roster_hours` against 126 h of المطلوب — six PH days at twelve hours — and every one of
 * those hours is either owed or not owed depending on which word the reader had in mind.
 */
const HOURS_DELTA: FlipHoursDelta = {
  employment_contract_id: CONTRACT_ID,
  period: PERIOD,
  required_seconds_before: hours(174),
  required_seconds_after: hours(168),
  roster_seconds_before: hours(198),
  roster_seconds_after: hours(192),
}

/**
 * The gate's own transition row: A1 (morning, 06:00–18:00 @ 12:00) → A2 (evening), split at
 * the outgoing shift's own handover. `outgoing_seconds + incoming_seconds = seconds`, and
 * the database CHECKs that they do — the 6 that goes missing when a projection reads the
 * segment instead of the override is the defect this whole table exists to prevent.
 */
const TRANSITION_SPLIT: TransitionDayPreview = {
  employment_contract_id: CONTRACT_ID,
  person_id: PERSON_ID,
  date: NEXT_SUNDAY,
  rule_applied: 'split_at_handover',
  day_kind: 'work',
  outgoing_seconds: hours(6),
  incoming_seconds: hours(6),
  seconds: hours(12),
  outgoing_pattern_id: PATTERN_A1_ID,
  outgoing_pattern_code: 'A1',
  incoming_pattern_id: PATTERN_A2_ID,
  incoming_pattern_code: 'A2',
  over_16h: false,
}

/**
 * The money half. Phase 2's `MonthlyDryRunPayImpact` resolves the SAME subject before and
 * after — `TargetingSubject` carries no roster pattern — so today's honest delta is
 * `"0.0000"`, and the zero case below serves exactly that. THIS fixture carries a non-zero
 * at the scale the API declares, because a zero cannot show whether the string survived the
 * trip: `-35.4220` is the server's answer and `-35.422` is what a `parseFloat` plus
 * `fmtMoney(3)` leaves behind.
 */
const PAY_INDICATIVE: FlipPayImpact = {
  employment_contract_id: CONTRACT_ID,
  period: PERIOD,
  status: 'indicative',
  amount_before: '1234.5600',
  amount_after: '1199.1380',
  delta: '-35.4220',
  reason: null,
}

const PAY_NOT_COMPUTED: FlipPayImpact = {
  employment_contract_id: CONTRACT_ID,
  period: PERIOD,
  status: 'not_computed',
  amount_before: null,
  amount_after: null,
  delta: null,
  reason: NOT_COMPUTED_REASON,
}

function previewReport(over: Partial<FlipPreviewReport> = {}): FlipPreviewReport {
  return {
    preview_id: PREVIEW_ID,
    scope_kind: 'contract',
    scope_ref: CONTRACT_ID,
    effective_from: NEXT_SUNDAY,
    new_pattern_id: PATTERN_A2_ID,
    new_pattern_code: 'A2',
    transition_day_rule_applied: 'split_at_handover',
    // س6's answer: `toWireTime` trims Postgres's `HH:MM:SS` to `HH:MM` before it leaves.
    cutover_moment: '12:00',
    affected_contract_ids: [CONTRACT_ID],
    transition_days: [TRANSITION_SPLIT],
    hours_deltas: [HOURS_DELTA],
    pay_impact: [PAY_INDICATIVE],
    reopen_days: [],
    reopen_source: 'NoApprovals',
    inputs_hash: INPUTS_HASH,
    expires_at: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
    ...over,
  }
}

function flipEvent(report: FlipPreviewReport, over: Partial<FlipEventRow> = {}): FlipEventRow {
  return {
    id: FLIP_EVENT_ID,
    legal_entity_id: LEGAL_ENTITY_ID,
    actor_id: ACTOR_ID,
    // Read from configuration, never hard-coded (`gate.md` §2's flip-role row).
    authorised_role: 'project_manager',
    decided_at: new Date().toISOString(),
    effective_from: report.effective_from,
    scope_kind: report.scope_kind,
    scope_ref: report.scope_ref,
    new_pattern_id: report.new_pattern_id,
    transition_day_rule_applied: report.transition_day_rule_applied,
    reason: REASON,
    cutover_moment: report.cutover_moment,
    // PD-40: the event stores the picture the actor saw, not a recomputation.
    preview_report: report,
    affected_contract_ids: report.affected_contract_ids,
    compensation_allowance_rule_id: null,
    created_at: new Date().toISOString(),
    ...over,
  }
}

/**
 * The same report, as the server would have computed it for another `effective_from`.
 *
 * `computeFlipPreview` takes the transition day's date FROM `effective_from` and the hours
 * and pay periods from `periodOf(effective_from)`, so a stub that moved only the top-level
 * field would answer a re-preview with last week's picture — and a screen that displayed it
 * faithfully would pass.
 */
function movedTo(report: FlipPreviewReport, effectiveFrom: string): FlipPreviewReport {
  if (!effectiveFrom || effectiveFrom === report.effective_from) return report
  const period = effectiveFrom.slice(0, 7)
  return {
    ...report,
    effective_from: effectiveFrom,
    transition_days: report.transition_days.map((day) => ({ ...day, date: effectiveFrom })),
    hours_deltas: report.hours_deltas.map((delta) => ({ ...delta, period })),
    pay_impact: report.pay_impact.map((impact) => ({ ...impact, period })),
  }
}

const PAST_FLIP: FlipEventRow = flipEvent(
  movedTo(previewReport({ preview_id: '01JFLIPPREVIEW0000000000' }), PAST_FLIP_DATE),
  { id: PAST_FLIP_ID, effective_from: PAST_FLIP_DATE, reason: PAST_FLIP_REASON },
)

// The scope the picker walks. ONE site, ONE department, ONE contract, ONE person — gate
// §3.6 flips «that employee», and a fixture of one means the id the preview posts can be
// asserted against a constant however the wiring renders the option.

const SITE: SiteRow = {
  id: SITE_ID,
  legal_entity_id: LEGAL_ENTITY_ID,
  client_id: '01JCLIENT0000000000000CL2',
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
  created_at: '2026-01-04T07:00:00.000Z',
}

const DEPARTMENT: DepartmentRow = {
  id: DEPT_ID,
  legal_entity_id: LEGAL_ENTITY_ID,
  site_id: SITE_ID,
  code: 'MINE-A',
  name_ar: 'التعدين — شفت A',
  name_en: 'Mining shift A',
  opened_on: '2026-01-01',
  closed_on: null,
  outside_base_contract: false,
  price_list_override_id: null,
  cost_centre: null,
  headcount: 1,
  created_by: 'seed',
  created_at: '2026-01-04T07:00:00.000Z',
}

const PERSON: PersonRow = {
  id: PERSON_ID,
  legal_entity_id: LEGAL_ENTITY_ID,
  master_job_number: '11402',
  name_ar: 'سامي عبدالله المعايطة',
  name_en: 'Sami Abdullah Al-Maaytah',
  nationality_id: null,
  hire_date: '2025-03-01',
  gender: 'male',
  status: 'active',
  ss_enrolled: true,
  ss_enrolled_from: null,
  ss_number: null,
  fingerprint_exempt: false,
  primary_contract_id: CONTRACT_ID,
  phone: null,
  notes: null,
  merged_into_person_id: null,
  merged: false,
  archived_at: null,
  created_at: '2025-03-01T06:00:00.000Z',
}

const CONTRACT: EmploymentContractRow = {
  id: CONTRACT_ID,
  legal_entity_id: LEGAL_ENTITY_ID,
  person_id: PERSON_ID,
  site_id: SITE_ID,
  department_id: DEPT_ID,
  work_package_id: null,
  job_title_id: '01JJOBTITLE000000OPER0001',
  grade_id: null,
  contract_type_id: null,
  attendance_type: 'شفتات',
  effective_from: '2025-03-01',
  effective_to: null,
  pay_rate_kind: 'monthly',
  billing_title_id: null,
  overtime_eligible: true,
  is_primary: true,
  pay_model_override_id: null,
  device_work_code: null,
  supersedes_contract_id: null,
  status: 'active',
  closed_reason_code_id: null,
  tags: [],
  created_at: '2025-03-01T06:00:00.000Z',
}

/**
 * The two patterns the flip moves between, by the codes the CORPUS uses — `A1` and `A2`,
 * the Phosphate crews of the 403-day plan. `packages/seed-data`'s `PATTERNS` calls them
 * `PT-JPMC-A1` and `PT-JPMC-A2`; the two sets cannot both be on screen, which is what makes
 * the prototype's fallback visible.
 */
const patternRow = (id: string, code: string, nameAr: string, crew: number): PatternRow => ({
  id,
  legal_entity_id: LEGAL_ENTITY_ID,
  scope_site_id: SITE_ID,
  scope_department_id: DEPT_ID,
  code,
  name_ar: nameAr,
  name_en: null,
  period_kind: 'monthly_slice',
  period_start: `${PERIOD}-01`,
  // `insertSlice()` writes `lastDayOfMonth(month)`: a monthly slice ends on the month's last
  // day, never on its first.
  period_end: LAST_DAY_OF_PERIOD,
  generated_from_cycle_id: '01JCYCLE00000000PHOSPH01',
  generator_version: 1,
  crew_offset: crew,
  sliced_from_pattern_id: '01JPATTERN00000PLAN2026A',
  authored: false,
  person_id: null,
  dedup_of_pattern_id: null,
  period_seconds: hours(174),
  work_days: 15,
  rest_days: 15,
  boundary_split_days: 4,
  retired_at: null,
  created_by: 'seed',
  created_at: '2026-01-04T07:00:00.000Z',
})

// The NAMES carry no «A1» and no «A2», deliberately: `showsCode('A2')` has to be answered
// by the pattern's CODE and by nothing else. A fixture whose Arabic name contained the code
// would let a screen that renders only the name pass every assertion below about the codes
// the transition row is supposed to be naming.
const PATTERN_A1 = patternRow(PATTERN_A1_ID, 'A1', 'الفوسفات — صباحي ثابت', 0)
const PATTERN_A2 = patternRow(PATTERN_A2_ID, 'A2', 'الفوسفات — مسائي ثابت', 1)

/** In `packages/seed-data` and in nothing the server sends — the fallback detector. */
const PROTOTYPE_PATTERN_CODES = /PT-(JPMC|CEM|SHD|AMCO)-/

/** The list envelope every list endpoint returns (CONVENTIONS §4, `ListResponse`). */
const listOf = <T,>(rows: readonly T[], totalRows: readonly T[] = rows) => ({
  rows,
  // `FlipController.list` passes the service's count over the filtered set before page/limit.
  total_row_count: totalRows.length,
  totals: {},
})

/** `preview.ts`'s `BackdatedFlip`, envelope and Arabic message verbatim. */
const backdatedFlip = (effectiveFrom: string) => ({
  code: 'BackdatedFlip',
  message_ar: `تاريخ التطبيق ${effectiveFrom} أقدم من اليوم ${TODAY} — القلب يسري للأمام فقط`,
  message_en:
    `effective_from ${effectiveFrom} is before today (${TODAY}, Asia/Amman) — a flip is forward-only`,
  details: { effective_from: effectiveFrom, today: TODAY },
  trace_id: '01JTRACE00000000000000409',
})

/**
 * `confirm.ts`'s `PreviewStale`, verbatim. THE CODE IS `PreviewStale`, not `StalePreview`:
 * `gate.md` §2's `flip-preview-stale` row and its `inv-22` row both write it the other way
 * round, and §2a records the correction (PD-82 — phase 1 defined `PreviewStale` for exactly
 * this refusal). A screen keyed on the gate's spelling would treat the one refusal it must
 * recover from as an unknown error.
 */
const previewStale = (previewId: string) => ({
  code: 'PreviewStale',
  message_ar: `المعاينة ${previewId} لم تعد تعكس حالة النظام الحالية`,
  message_en: `preview ${previewId} no longer reflects the current state — re-preview before confirming`,
  details: {
    preview_id: previewId,
    preview_inputs_hash: INPUTS_HASH,
    current_inputs_hash: 'ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb',
  },
  trace_id: '01JTRACE00000000000000410',
})

/** `PermissionGuard`'s 403, and the branch `FlipController` re-checks by hand. */
const previewDenied = {
  code: 'PermissionDenied',
  message_ar: 'ليست لديك صلاحية لهذا الإجراء',
  message_en: 'this action requires one of: rostering.flip.preview',
  details: { required: ['rostering.flip.preview'] },
  trace_id: '01JTRACE00000000000000403',
}

const notFound = (entity: string, id: string) => ({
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
  /** Preview and confirm share `POST /api/flips`; only the query string tells them apart. */
  when?: (req: Recorded) => boolean
}

let routes: Route[] = []
let calls: Recorded[] = []
/** Mutable per test: the confirm appends, so a refetch sees the list as the server holds it. */
let flips: FlipEventRow[] = []
/** What the preview endpoint answers with, in order; the last one repeats. */
let previewQueue: FlipPreviewReport[] = []
/** Every report the server has actually issued — what `confirm` will accept an id for. */
let issued: FlipPreviewReport[] = []

/** Later registrations win, so a test can override a default without unstubbing. */
function serve(method: string, path: RegExp, reply: Route['reply'], when?: Route['when']) {
  routes.unshift({ method, path, reply, when })
}

const isPreviewCall = (req: Recorded) => req.query.get('preview') === 'true'
const isConfirmCall = (req: Recorded) => req.query.get('preview') !== 'true'

beforeEach(() => {
  routes = []
  calls = []
  flips = [PAST_FLIP]
  previewQueue = [previewReport()]
  issued = []

  vi.stubGlobal(
    'fetch',
    vi.fn((input: unknown, init: RequestInit = {}) => {
      const url = new URL(String(input), 'http://tajwal.test')
      const recorded: Recorded = {
        method: (init.method ?? 'GET').toUpperCase(),
        path: url.pathname,
        query: url.searchParams,
        body: typeof init.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : undefined,
        headers: new Headers(init.headers as HeadersInit | undefined),
      }
      calls.push(recorded)

      for (const route of routes) {
        const match = route.path.exec(recorded.path)
        if (!match || route.method !== recorded.method) continue
        if (route.when && !route.when(recorded)) continue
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
            message_en: `r06.spec.tsx has no route for ${recorded.method} ${recorded.path}`,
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

/** The seeded starting state: one scope, two patterns, one past flip, preview and confirm. */
function serveSeededState() {
  serve('GET', /^\/api\/sites$/, { body: listOf([SITE]) })
  serve('GET', /^\/api\/sites\/[^/]+$/, { body: SITE })
  // `GET /sites/{id}/departments` and NOT `GET /departments`: `DepartmentController` declares
  // `:id`, `POST`, `PUT` and `close` — there is no departments list route to answer, and a
  // stub that invented one would let a wiring that reached for it pass here and 404 in the app.
  serve('GET', /^\/api\/sites\/[^/]+\/departments$/, { body: listOf([DEPARTMENT]) })
  serve('GET', /^\/api\/sites\/[^/]+\/departments\/[^/]+\/contracts$/, { body: listOf([CONTRACT]) })
  serve('GET', /^\/api\/persons$/, { body: listOf([PERSON]) })
  serve('GET', /^\/api\/persons\/[^/]+$/, { body: PERSON })
  serve('GET', /^\/api\/persons\/[^/]+\/contracts$/, { body: listOf([CONTRACT]) })
  serve('GET', /^\/api\/patterns\/([^/]+)$/, (_req, match) => {
    const row = [PATTERN_A1, PATTERN_A2].find((pattern) => pattern.id === match[1])
    return row ? { body: row } : { status: 404, body: notFound('pattern', match[1] ?? '') }
  })
  serve('GET', /^\/api\/patterns$/, { body: listOf([PATTERN_A1, PATTERN_A2]) })
  serve('GET', /^\/api\/roles$/, {
    body: listOf([{ id: '01JROLE000000000000PROJECT', code: 'project_manager', name_ar: 'مدير المشروع' }]),
  })

  // A function, not a literal: the confirm below REPLACES `flips`, and a body captured at
  // registration time would hand every later read the list as it stood before the flip.
  serve('GET', /^\/api\/flips$/, (req) => {
    const page = Number(req.query.get('page') ?? '1')
    const limit = Number(req.query.get('limit') ?? '50')
    return { body: listOf(flips.slice((page - 1) * limit, page * limit), flips) }
  })
  serve('GET', /^\/api\/flips\/([^/]+)$/, (_req, match) => {
    const row = flips.find((flip) => flip.id === match[1])
    return row ? { body: row } : { status: 404, body: notFound('flip event', match[1] ?? '') }
  })

  /**
   * `POST /api/flips?preview=true`. Forward-only is enforced HERE, by the server, exactly
   * as `previewFlip()` does it — `assertForwardOnly()` runs before anything is computed.
   */
  serve(
    'POST',
    /^\/api\/flips$/,
    (req) => {
      const effectiveFrom = String(req.body?.['effective_from'] ?? '')
      if (effectiveFrom && effectiveFrom < TODAY) {
        return { status: 409, body: backdatedFlip(effectiveFrom) }
      }
      const next = previewQueue.length > 1 ? previewQueue.shift()! : previewQueue[0]!
      const report = movedTo(next, effectiveFrom)
      issued.push(report)
      return { body: report }
    },
    isPreviewCall,
  )

  /**
   * `POST /api/flips`. An id the server never issued — or one it issued before the world
   * moved — is `409 PreviewStale`, because applying something other than what was previewed
   * is worse than failing.
   */
  serve(
    'POST',
    /^\/api\/flips$/,
    (req) => {
      const previewId = String(req.body?.['preview_id'] ?? '')
      const report = issued.find((candidate) => candidate.preview_id === previewId)
      if (!report) return { status: 409, body: previewStale(previewId) }
      const event = flipEvent(report, { reason: String(req.body?.['reason'] ?? REASON) })
      flips = [event, ...flips]
      return { body: event }
    },
    isConfirmCall,
  )
}

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[R6.path]}>
        <R06Flip screen={R6} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

// ── reading the page ────────────────────────────────────────────────────────

const callsTo = (method: string, path: RegExp) =>
  calls.filter((call) => call.method === method && path.test(call.path))

const previewCalls = () => callsTo('POST', /^\/api\/flips$/).filter(isPreviewCall)
const confirmCalls = () => callsTo('POST', /^\/api\/flips$/).filter(isConfirmCall)

const idempotencyKeyOf = (call: Recorded) => call.headers.get('Idempotency-Key') ?? undefined

const bodyText = () => (document.body.textContent ?? '').replace(/\s+/g, ' ')

/**
 * The WORKSPACE alone — `Page`'s `<main>`, without the header it paints on every render out
 * of the screen registry (the title and the summary). Any assertion about a LABEL belongs
 * here: `document.body` carries the chrome, and the chrome answers for words the screen
 * itself never rendered.
 */
const mainText = () => (document.querySelector('main')?.textContent ?? '').replace(/\s+/g, ' ')

/**
 * `value` on screen as a number IN ITS OWN RIGHT — not as the tail of a longer one. «2.0»
 * is the tail of «192.0», and «-35.422» is a prefix of «-35.4220», so a plain
 * `toContain` would answer yes to both the thing being asserted and the thing being
 * refused. `queryAllByText` is no better: `<Num suffix>` puts the unit inside the same
 * element, so exact-text matching misses a number that is really on the page.
 */
function showsNumber(value: string): boolean {
  const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(^|[^\\d.,])${escaped}([^\\d.]|$)`).test(bodyText())
}

/** A code rendered on its own — «A1», not the «A1» at the end of «PT-JPMC-A1». */
const showsCode = (code: string) => new RegExp(`(^|[^-\\w])${code}([^\\w]|$)`).test(bodyText())

/** The input/select/textarea of the `<Field>` whose label matches; undefined if there is none. */
function findFieldControl(label: RegExp, root: HTMLElement = document.body): HTMLElement | undefined {
  const found = Array.from(root.querySelectorAll('label')).find((candidate) =>
    label.test(candidate.textContent ?? ''),
  )
  if (!found) return undefined
  const inner = found.querySelector<HTMLElement>('input, select, textarea')
  if (inner) return inner
  return found.parentElement?.querySelector<HTMLElement>('input, select, textarea') ?? undefined
}

function fieldControl(label: RegExp): HTMLElement {
  const control = findFieldControl(label)
  if (!control) throw new Error(`R-6 has no field labelled ${label} on screen`)
  return control
}

/** The `<Field>` wrapper a control sits in — where `Field error` renders (DS-33). */
function fieldOf(control: HTMLElement): HTMLElement {
  let node: HTMLElement | null = control.parentElement
  while (node && !node.querySelector('label')) node = node.parentElement
  if (!node) throw new Error('the control is not inside a <Field>')
  return node
}

function selectLabelled(label: RegExp): HTMLSelectElement | undefined {
  const control = findFieldControl(label)
  return control instanceof HTMLSelectElement ? control : undefined
}

const optionMatching = (select: HTMLSelectElement, pattern: RegExp) =>
  Array.from(select.options).find((option) => pattern.test(option.textContent ?? ''))

function chooseOption(select: HTMLSelectElement, pattern: RegExp, what: string) {
  const option = optionMatching(select, pattern)
  if (!option) throw new Error(`the ${what} control offers nothing matching ${pattern}`)
  fireEvent.change(select, { target: { value: option.value } })
}

function actionButton(name: RegExp, why: string): HTMLElement {
  const [button] = screen.queryAllByRole('button', { name })
  if (!button) throw new Error(`R-6 offers no ${name} control — ${why}`)
  return button
}

const buttonIfPresent = (name: RegExp) => screen.queryAllByRole('button', { name })[0]

/**
 * The rendered height a target DECLARES. There is no layout in jsdom, and the declaration
 * is the right observable anyway: `Button touch` renders `min-h-[44px]`, `IconButton touch`
 * renders `h-11`, and a control that declares neither is one somebody forgot to pass
 * `touch` to (DS-54 — «أهداف لمس ≥ 44px» on any screen a supervisor uses on a tablet).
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

/** Filled emphasis — DS-43/DS-44's primary and danger fills. Secondary is white. */
const isEmphasised = (element: Element) =>
  /bg-(blue|red|emerald)-600/.test(element.getAttribute('class') ?? '')

// ── driving the screen ──────────────────────────────────────────────────────

/**
 * Wait until the setup form can be filled: the new-pattern control exists and the server's
 * patterns are in it. In the prototype this is true on the first paint, because the options
 * come from a module-level array — which is exactly what the assertions downstream refuse.
 */
async function waitForTheSetupForm() {
  await waitFor(() => {
    const patterns = selectLabelled(/النمط الجديد/)
    if (!patterns) throw new Error('R-6 has no «النمط الجديد» control on screen')
    if (!optionMatching(patterns, /A2/)) {
      throw new Error(
        'the «النمط الجديد» control offers no pattern «A2» — GET /api/patterns is not feeding it',
      )
    }
  })
}

/**
 * Fill the flip gate.md §3.6 describes: one employee, from A1 to A2, effective next Sunday.
 * The date is set BEFORE the pattern, because a pattern's identity includes its period
 * (BR-14) and a wiring that re-queries `/patterns` when the date moves must be allowed to.
 */
async function fillTheFlip(effectiveFrom: string) {
  const scope = buttonIfPresent(/شخص واحد|عقد واحد|موظف واحد/)
  if (scope) fireEvent.click(scope)

  await waitFor(() => {
    const employees = selectLabelled(/الموظف|العقد/)
    if (!employees) throw new Error('R-6 offers no way to pick the one employee gate.md §3.6 flips')
    if (employees.options.length === 0) {
      throw new Error('the employee picker is empty — the contract list never arrived')
    }
  })
  const employees = selectLabelled(/الموظف|العقد/)!
  fireEvent.change(employees, { target: { value: employees.options[0]!.value } })

  fireEvent.change(fieldControl(/تاريخ السريان|تاريخ التطبيق/), { target: { value: effectiveFrom } })

  await waitForTheSetupForm()
  chooseOption(selectLabelled(/النمط الجديد/)!, /A2/, '«النمط الجديد»')

  const reason = findFieldControl(/تفصيل السبب|سبب القلب/) ?? document.querySelector('textarea')
  if (!reason) throw new Error('R-6 has no reason field — `flipPreviewSchema.reason` is mandatory')
  fireEvent.change(reason, { target: { value: REASON } })
}

/**
 * Fill it and ask the server. The wait is the assertion every case in this file inherits: a
 * screen that walks `PATTERNS` and `CYCLES` in the browser never sends this request, and a
 * preview that was never requested cannot be the preview the confirm carries.
 */
async function requestPreview(effectiveFrom: string = NEXT_SUNDAY) {
  await waitForTheSetupForm()
  await fillTheFlip(effectiveFrom)
  const before = previewCalls().length
  fireEvent.click(actionButton(/معاينة/, 'spec §5 makes *preview* R-6’s only route to a confirm'))
  await waitFor(() =>
    expect(
      previewCalls().length,
      'R-6 never posted POST /api/flips?preview=true — the preview is still walked in the ' +
        'browser out of packages/seed-data, so nothing on the next screen came from the server',
    ).toBeGreaterThan(before),
  )
}

/** Tick whatever the screen requires before it will confirm (the re-open acknowledgement). */
function acknowledgeIfAsked() {
  for (const box of Array.from(document.querySelectorAll<HTMLInputElement>('input[type=checkbox]'))) {
    if (!box.checked) fireEvent.click(box)
  }
}

/**
 * Answer a reason prompt if the confirm opens one (PD-44). Scoped to the Modal/Drawer
 * overlay — neither primitive sets `role="dialog"` — so this can never click the confirm
 * button a second time when there is no prompt.
 */
function answerReasonPromptIfAsked() {
  const dialog = document.querySelector<HTMLElement>('.fixed.inset-0.z-50')
  if (!dialog) return
  const box = dialog.querySelector<HTMLElement>('textarea, input[type=text]')
  if (box) fireEvent.change(box, { target: { value: REASON } })
  const [go] = Array.from(dialog.querySelectorAll<HTMLButtonElement>('button')).filter((button) =>
    /تأكيد|تنفيذ|حفظ/.test(button.textContent ?? ''),
  )
  if (go) fireEvent.click(go)
}

function confirmTheFlip() {
  acknowledgeIfAsked()
  fireEvent.click(
    actionButton(/تأكيد|تنفيذ القلب/, 'gate.md §3.6 ends with «confirm» and §4 gives it POST /flips'),
  )
  answerReasonPromptIfAsked()
}

async function waitForConfirm() {
  await waitFor(() =>
    expect(
      confirmCalls().length,
      'the confirm sent nothing to POST /api/flips — the flip is still a setState',
    ).toBeGreaterThan(0),
  )
  return confirmCalls()[0]!
}

/** Back to the setup step, so the flip can be re-previewed against different inputs. */
function backToEdit() {
  const back = buttonIfPresent(/رجوع|تعديل الإعداد|تعديل المدخلات/)
  if (!back) throw new Error('the preview offers no way back to the inputs it was computed from')
  fireEvent.click(back)
}

// ── the preview is the server's answer, not the browser's arithmetic ────────

describe('the preview is asked for, never computed here', () => {
  it('asks which patterns this flip may move to, with the period BR-14 requires', async () => {
    serveSeededState()
    mount()
    await waitForTheSetupForm()
    fireEvent.change(fieldControl(/تاريخ السريان|تاريخ التطبيق/), { target: { value: NEXT_SUNDAY } })

    await waitFor(() =>
      expect(
        callsTo('GET', /^\/api\/patterns$/).length,
        'R-6 never asked for GET /api/patterns — the «النمط الجديد» list is still the PATTERNS array',
      ).toBeGreaterThan(0),
    )

    // BR-14: a pattern's identity is `(code, site/department, period)`. `parseListPatternsQuery`
    // refuses a query without a period with `422 PatternScopeRequired`, and the message says
    // why — «a query without a period does not return the wrong pattern, it returns A pattern,
    // and nothing downstream can tell which». A picker that omits it offers a list of one
    // arbitrary version of every code.
    const requests = callsTo('GET', /^\/api\/patterns$/)
    expect(
      requests.every((call) => (call.query.get('period') ?? '') !== ''),
      'a GET /api/patterns went out with no period — that is a 422 PatternScopeRequired',
    ).toBe(true)
    expect(
      requests.map((call) => call.query.get('period')),
      'no pattern query named the month the flip lands in — the list is not scoped to the flip',
    ).toContain(PERIOD)

    // And what came back is what is offered: `A2` is the corpus code; `PT-JPMC-A2` is the
    // prototype's.
    const patterns = selectLabelled(/النمط الجديد/)!
    expect(
      Array.from(patterns.options).map((option) => option.textContent ?? '').join(' | '),
      'the pattern picker is still listing packages/seed-data’s codes',
    ).not.toMatch(PROTOTYPE_PATTERN_CODES)
  })

  it('offers a department flip its own and the site-wide patterns, and a site flip only site-wide ones (PD-503)', async () => {
    serveSeededState()
    const SITE_WIDE = { ...patternRow('01JPATTERN0000000SITEWIDE', 'SW1', 'نمط الموقع كله', 0), scope_department_id: null }
    // One site, one department: with or without `?department=` the server answers the same
    // three — the site flip's narrowing to site-wide is the screen's, not the server's.
    serve('GET', /^\/api\/patterns$/, { body: listOf([PATTERN_A1, PATTERN_A2, SITE_WIDE]) })
    mount()
    await waitForTheSetupForm()
    const offered = () => Array.from(selectLabelled(/النمط الجديد/)!.options).map((option) => option.textContent ?? '').join(' | ')

    fireEvent.click(screen.getByRole('button', { name: /قسم محدد/ }))
    await waitFor(() => expect(offered()).toMatch(/SW1/))
    expect(offered()).toMatch(/A2/)
    expect(callsTo('GET', /^\/api\/patterns$/).at(-1)?.query.get('department')).toBe(DEPT_ID)

    // A site flip moves every department at once: a department's pattern cannot fit all of them.
    fireEvent.click(screen.getByRole('button', { name: /الموقع بالكامل/ }))
    // The site flip's patterns are another read: wait for ITS answer, not for the
    // department's list to empty out while it loads.
    await waitFor(() => expect(offered()).toMatch(/SW1/))
    expect(offered(), 'a department pattern is offered to a site flip').not.toMatch(/A2/)
    expect(callsTo('GET', /^\/api\/patterns$/).at(-1)?.query.get('department')).toBeNull()
  })

  it('posts the preview with the API’s own enums and ids, and an Idempotency-Key', async () => {
    serveSeededState()
    mount()
    await requestPreview()

    const [post] = previewCalls()
    expect(post?.path, 'the preview is not a path segment — `?preview=true` is a query flag').toBe(
      '/api/flips',
    )
    expect(post?.query.get('preview')).toBe('true')

    // `flipPreviewSchema`. The scope kinds are `site | department | contract` — the
    // prototype's `ScopeType` is `site | dept | person`, and neither `dept` nor `person` is
    // a value this endpoint can receive. `contract` is the right one for one employee
    // because a person may hold two employment contracts (case A8's whole point) and every
    // field of the report is keyed by `employment_contract_id`.
    expect(post?.body?.['scope_kind'], 'the scope kind is not one the API accepts').toBe('contract')
    expect(post?.body?.['scope_ref'], 'the scope ref is not the contract that was picked').toBe(
      CONTRACT_ID,
    )
    expect(post?.body?.['effective_from'], 'the flip carries no effective date').toBe(NEXT_SUNDAY)

    // `new_pattern_id` is an id. The prototype's whole model is the CODE (`newPatternCode`),
    // and a code is not a key: BR-14 says the same code names a different pattern in another
    // site or another month.
    expect(post?.body?.['new_pattern_id'], 'the new pattern went out as a code, not an id').toBe(
      PATTERN_A2_ID,
    )

    expect(String(post?.body?.['reason'] ?? ''), 'the reason the actor typed did not travel').toContain(
      REASON,
    )

    // Omitted or null means «the cycle's own rule», which the event then records
    // (`resolveTransitionDayRule`). What it may never be is an Arabic label: `z.enum(...)`
    // rejects «تقسيم 6/6» as `ValidationFailed` before the service is reached.
    const rule = post?.body?.['transition_day_rule']
    expect(
      rule === null || rule === undefined || TRANSITION_DAY_RULES.includes(rule as never),
      `transition_day_rule went out as ${JSON.stringify(rule)} — the enum is ${TRANSITION_DAY_RULES.join(' | ')}`,
    ).toBe(true)

    // Two deliberate previews are two intentions; one preview clicked twice on a slow tablet
    // connection is not two `flip_preview` rows to reconcile afterwards.
    expect(idempotencyKeyOf(post!), 'the preview went out without an Idempotency-Key').toBeTruthy()

    // A preview writes NOTHING (`withScratchConnection`, rolled back unconditionally), and it
    // is not a confirm.
    expect(confirmCalls(), 'previewing confirmed the flip').toHaveLength(0)
  })

  it('offers only the transition rules the API can receive', async () => {
    serveSeededState()
    mount()
    await waitForTheSetupForm()

    // `TRANSITION_DAY_RULES` is `double_shift | enforced_rest | split_at_handover`. The
    // prototype offers a different set of three: «تقسيم 6/6» plus two «ساعات كاملة» rules
    // that name no rule the enum contains — while `double_shift` (an eighteen-hour day that
    // raises FR-ATT-9's alert) and `enforced_rest` (a zero-hour day) have no control at all.
    // Both mistakes are silent: one is a 422 the user cannot read, the other is a rule
    // nobody can choose.
    const offered = bodyText()
    for (const absent of ['ساعات كاملة لليوم الداخل', 'ساعات كاملة لليوم الخارج']) {
      expect(
        offered,
        `«${absent}» is offered as a transition rule and the API has no such value`,
      ).not.toContain(absent)
    }
    expect(offered, 'no control for `split_at_handover`').toMatch(/تقسيم|تسليم/)
    expect(offered, 'no control for `double_shift` — an 18-hour day cannot be chosen').toMatch(/مزدوج/)
    expect(offered, 'no control for `enforced_rest` — a 0-hour day cannot be chosen').toMatch(/راحة/)
  })

  it('leaves no confirm control when the server refuses the preview', async () => {
    serveSeededState()
    serve('POST', /^\/api\/flips$/, { status: 403, body: previewDenied }, isPreviewCall)
    mount()
    await requestPreview()

    // `FlipController` re-checks `rostering.flip.preview` by hand, because the route admits
    // either flip permission and an actor holding only one of them must still be refused the
    // other BY NAME. On the screen the consequence is blunter than the permission: the
    // prototype's «معاينة الأثر» is a `setStep('preview')` and nothing else, so a refused
    // preview still lands on a page with «تأكيد القلب» on it — a confirm button for a preview
    // that does not exist.
    await waitFor(() =>
      expect(screen.getAllByText(previewDenied.message_ar).length).toBeGreaterThan(0),
    )
    expect(
      screen.queryAllByRole('button', { name: /تأكيد/ }),
      'the preview was refused and the screen offered a confirm anyway',
    ).toHaveLength(0)
    expect(confirmCalls(), 'a flip was confirmed against a preview the server refused').toHaveLength(0)
  })
})

// ── س6: where does the cut fall? ────────────────────────────────────────────

describe('the cut-over moment is stated before the confirm is possible', () => {
  it('states the Sunday and the handover time as one moment', async () => {
    serveSeededState()
    mount()
    await requestPreview()

    // س6, the question the customer asked and the prototype did not answer: «وين بوقفه ووين
    // بخليه؟». `cutover_moment` is the outgoing shift's own `handover_moment` trimmed to
    // `HH:MM` — 12:00 for the morning crew — and it is the ONE field the report carries per
    // FLIP rather than per day (PD-69). gate.md §3.6 asks for it as «the cut-over Sunday
    // hh:mm»: the weekday, because that is how the operator holds the date in mind, and the
    // time, because a date alone does not say which half of the day each pattern owns.
    const shown = await waitFor(() => {
      const text = bodyText()
      if (!text.includes('12:00')) {
        throw new Error('the preview never shows the handover time — س6 is still unanswered on screen')
      }
      return text
    })
    expect(shown, 'the preview does not say WHICH day the cut falls on').toContain(
      displayed(NEXT_SUNDAY),
    )
    expect(shown, 'the cut-over does not name the weekday gate.md §3.6 reads it by').toMatch(/أحد/)
    expect(
      shown,
      'the date and the time are not shown together — a cut-over split across the page is two ' +
        'facts the reader has to join, and joining them wrongly is the whole of س6',
    ).toMatch(
      new RegExp(`${displayed(NEXT_SUNDAY).replace(/\//g, '\\/')}[\\s\\S]{0,40}12:00|12:00[\\s\\S]{0,40}${displayed(NEXT_SUNDAY).replace(/\//g, '\\/')}`),
    )

    // And only now may the flip be confirmed. spec §5: *confirm is enabled only after a
    // preview and posts its id*.
    expect(
      actionButton(/تأكيد|تنفيذ القلب/, 'a preview that cannot be confirmed is a dead end'),
    ).toBeTruthy()
  })

  it('shows no time at all for a rule that stands on no handover — never midnight', async () => {
    serveSeededState()
    previewQueue = [
      previewReport({
        transition_day_rule_applied: 'enforced_rest',
        cutover_moment: null,
        transition_days: [
          {
            ...TRANSITION_SPLIT,
            rule_applied: 'enforced_rest',
            day_kind: 'rest',
            outgoing_seconds: 0,
            incoming_seconds: 0,
            seconds: 0,
          },
        ],
      }),
    ]
    mount()
    await requestPreview()

    // `computeTransitionDay` returns `cutover_moment: null` for `enforced_rest` and
    // `double_shift`: neither stands on a single shift's handover. Rendering that null as
    // «00:00» states a fact — the roster turns over at midnight — that nobody computed, and
    // it is the WRONG fact, because under `enforced_rest` the day belongs to neither pattern.
    await waitFor(() => {
      const text = bodyText()
      if (!/راحة/.test(text)) {
        throw new Error('the preview does not name the rule the server applied (`enforced_rest`)')
      }
    })
    expect(bodyText(), 'a null cut-over moment was rendered as midnight').not.toMatch(/00:00/)
    expect(
      showsNumber('0.0'),
      'an enforced-rest transition day is zero hours and the preview does not say so',
    ).toBe(true)
  })
})

// ── the transition day ──────────────────────────────────────────────────────

describe('the transition day is the server’s 6 + 6, both halves of it', () => {
  it('shows the outgoing half, the incoming half and the day they add up to', async () => {
    serveSeededState()
    mount()
    await requestPreview()

    // gate.md §3.6's «the transition row 6 + 6», and the PRD §5.2.2 v1.1 note behind it: the
    // `EXCLUDE` constraint gives the flip date to ONE segment, so a projection that reads the
    // segment instead of `transition_day_override` silently drops the outgoing six hours.
    // 21,600 s of a man's month, gone, with nothing on any screen to show for it. A preview
    // that prints only the total is the same omission one layer up — 12 h is what BOTH a
    // correct split and a whole-day transfer look like from outside.
    await waitFor(() =>
      expect(
        showsNumber('6.0'),
        'the transition day does not show its halves — 6 h outgoing + 6 h incoming is the ' +
          'number gate.md §3.6 asks a human to read off this screen',
      ).toBe(true),
    )
    expect(showsNumber('12.0'), 'the transition day does not show the day it adds up to').toBe(true)

    // Which pattern hands over to which. `outgoing_pattern_code` and `incoming_pattern_code`
    // are on the wire precisely so this row is readable without a second lookup.
    expect(showsCode('A1'), 'the transition day does not name the pattern being left').toBe(true)
    expect(showsCode('A2'), 'the transition day does not name the pattern being joined').toBe(true)
    expect(bodyText(), 'the applied rule is not named beside the day it produced').toMatch(/تقسيم|تسليم/)
  })

  it('renders an 18-hour double shift with its >16 h signal, and names the rule the SERVER applied', async () => {
    serveSeededState()
    previewQueue = [
      previewReport({
        transition_day_rule_applied: 'double_shift',
        cutover_moment: null,
        transition_days: [
          {
            ...TRANSITION_SPLIT,
            rule_applied: 'double_shift',
            outgoing_seconds: hours(12),
            incoming_seconds: hours(6),
            seconds: hours(18),
            over_16h: true,
          },
        ],
      }),
    ]
    mount()
    await requestPreview()

    // THE POSITIVE CONTROL for the case above. A screen with «6 + 6» written into it — the
    // prototype's `transitionHours()` returns a literal 6 for its own «تقسيم 6/6» — passes
    // gate.md §3.6's row and fails here. The rule is resolved SERVER-side through three
    // levels (`resolveTransitionDayRule`), so the rule the user chose and the rule that was
    // applied are not the same field, and the event records the second.
    await waitFor(() =>
      expect(showsNumber('18.0'), 'an 18-hour double shift is not on the preview').toBe(true),
    )
    expect(showsNumber('12.0'), 'the outgoing pattern’s whole day is not shown').toBe(true)
    expect(showsNumber('6.0'), 'the incoming pattern’s half is not shown').toBe(true)
    expect(bodyText(), 'the preview does not name `double_shift` as the rule applied').toMatch(/مزدوج/)

    // FR-ATT-9: eighteen hours raises the >16 h alert in phase 3, and it must NOT block —
    // «the flip is a decision somebody with the authority made, and an alert that blocks it
    // is an alert that gets worked around» (`flip.ts`).
    expect(bodyText(), 'an over-16-hour transition day carries no warning').toMatch(
      /(يتجاوز|تجاوز|أكثر من)\s*16/,
    )
    expect(
      actionButton(/تأكيد|تنفيذ القلب/, 'the >16 h signal warns, it does not block'),
    ).toBeTruthy()
  })
})

// ── المطلوب and roster_hours ────────────────────────────────────────────────

describe('المطلوب and roster_hours are two quantities, never interchanged (PRD-INV-22)', () => {
  it('shows before and after for BOTH, for the month the flip lands in', async () => {
    serveSeededState()
    mount()
    await requestPreview()

    // The v1.0 defect: ONE WORD for two quantities. `required_hours` excludes public
    // holidays because a PH day demands nothing of the employee; `roster_hours` includes
    // them at the day's own pattern hours because BR-6a's rest proration is about what the
    // PATTERN demanded. Four numbers, four different values — a screen that renders one of
    // them under the other's label cannot show all four, and a screen that renders only
    // المطلوب (as the prototype does, having no notion of `roster_hours` at all) shows two.
    await waitFor(() =>
      expect(
        showsNumber('174.0'),
        'المطلوب before the flip is not on the preview — the hours are still walked in the browser',
      ).toBe(true),
    )
    expect(showsNumber('168.0'), 'المطلوب after the flip is not on the preview').toBe(true)
    expect(showsNumber('198.0'), '`roster_hours` before the flip is not on the preview').toBe(true)
    expect(showsNumber('192.0'), '`roster_hours` after the flip is not on the preview').toBe(true)

    // Read off the WORKSPACE, never off `document.body`. `Page` paints the screen's title —
    // «قلب الروستر (Flip)» — and its registry summary, which contains the word «المطلوب»,
    // into the header on EVERY render: a `bodyText()` assertion about either word is
    // answered by the chrome before the screen is consulted, and could never fail.
    expect(mainText(), 'nothing on the preview is labelled المطلوب').toContain('المطلوب')
    expect(
      mainText(),
      'nothing on the preview is labelled `roster_hours` — «ساعات الروستر» is what R-7 calls ' +
        'the same quantity (docs/screens-ar.md), and «روستر» alone is the screen’s own title',
    ).toContain('ساعات الروستر')

    // And which month they are about. `computeFlipPreview` derives the period from
    // `effective_from` — the numbers are a claim about ONE month, and an unlabelled pair of
    // hours is a claim about none.
    expect(bodyText(), 'the before/after numbers do not say which month they describe').toMatch(
      PERIOD_SHOWN,
    )
  })

  it('names the patterns by the codes the server gave them, and no pattern out of the seed', async () => {
    serveSeededState()
    mount()

    // The renders-nothing guard: `Page` paints the screen's own title on every render, so a
    // component that threw on its first fetch fails HERE before it fails on anything subtler.
    expect(
      screen.getAllByText(/قلب الروستر/).length,
      'R-6 rendered nothing at all',
    ).toBeGreaterThan(0)

    await requestPreview()

    // CONVENTIONS §6 is explicit that a wired screen DELETES its fake-data fallback rather
    // than commenting it out, and this is why: `PT-JPMC-A2` and `A2` are two names for
    // nothing in common — one is a row in `packages/seed-data`, the other is a pattern in the
    // database with a period and a crew offset. A flip posted against the first moves nobody.
    await waitFor(() => expect(showsCode('A2'), 'the new pattern is not named by its code').toBe(true))
    expect(
      bodyText(),
      'a packages/seed-data pattern code is on screen — R-6 is still reading PATTERNS',
    ).not.toMatch(PROTOTYPE_PATTERN_CODES)
    expect(showsCode('A1'), 'the pattern being left is not named').toBe(true)
  })
})

// ── the money half ──────────────────────────────────────────────────────────

describe('the pay delta is indicative, and «not computed» is not a zero', () => {
  it('marks the delta «تقديري» and renders the amount exactly as it arrived', async () => {
    serveSeededState()
    mount()
    await requestPreview()

    // PRD §5.2.2 asks for "instant recalculation of pay impact" and means the exact number.
    // Phase 2 cannot produce it — the pay models arrive in phase 5 — so what this is, is the
    // phase-0 `DryRunEvaluator`'s answer, and it says so on the screen. «تقديري» is not
    // decoration: an operations manager who reads this as the payroll figure will quote it.
    await waitFor(() =>
      expect(bodyText(), 'the pay delta is not marked «تقديري»').toContain('تقديري'),
    )

    // INV-5 does not stop at the network boundary. `-35.4220` is what the server sent;
    // `-35.422` is what a `Number()` plus `fmtMoney(3)` leaves behind, and it is a different
    // number in a system whose corpus convention is four decimals.
    expect(
      showsNumber('-35.4220'),
      'the indicative delta the server sent is not on the preview',
    ).toBe(true)
    expect(
      showsNumber('-35.422'),
      'the money string was parsed and re-formatted — INV-5 says the exact string the server ' +
        'sent is the one that renders, at the scale it declared',
    ).toBe(false)
  })

  it('renders a delta that really is zero as a zero', async () => {
    serveSeededState()
    previewQueue = [
      previewReport({
        // `MonthlyDryRunPayImpact`'s honest phase-2 answer: before and after resolve the SAME
        // subject, because `TargetingSubject` carries no roster pattern and `pay_model.monthly`
        // has no pattern-sensitive input. Zero, and it means zero.
        pay_impact: [
          { ...PAY_INDICATIVE, amount_before: '1234.5600', amount_after: '1234.5600', delta: '0.0000' },
        ],
      }),
    ]
    mount()
    await requestPreview()

    // Half of the pairing below: a screen that renders every pay impact as «غير محتسب» passes
    // the next case and fails this one.
    await waitFor(() =>
      expect(showsNumber('0.0000'), 'an indicative delta of zero is not shown as zero').toBe(true),
    )
    expect(
      bodyText(),
      'a computed zero was reported as «not computed» — the rules engine answered, and the answer was nought',
    ).not.toMatch(/غير محتسب|لم يُحتسب|تعذّر الاحتساب/)
  })

  it('says «غير محتسب» with the server’s reason, and shows no amount at all', async () => {
    serveSeededState()
    previewQueue = [previewReport({ pay_impact: [PAY_NOT_COMPUTED] })]
    mount()
    await requestPreview()

    // The other half. `not_computed` is «structurally different from a delta of zero, and
    // conflating the two is how a screen tells somebody a flip is free» (`flip.ts`). Both of
    // its causes are deliberate halts — `NoRuleResolves` and `AmbiguousRuleResolution` — and
    // both mean the same thing to the reader: nobody knows what this costs.
    await waitFor(() =>
      expect(bodyText(), 'a pay impact that could not be computed is not marked as such').toMatch(
        /غير محتسب|لم يُحتسب|تعذّر الاحتساب/,
      ),
    )

    // `amount_before`, `amount_after` and `delta` are all null. Rendering a null money field
    // through a formatter that coerces — `fmtMoney(Number(null))` is `0.000` — is exactly the
    // conflation, arrived at by accident rather than by decision.
    for (const zero of ['0.0000', '0.000', '0.00']) {
      expect(
        showsNumber(zero),
        `a not_computed pay impact rendered as ${zero} — that tells somebody the flip is free`,
      ).toBe(false)
    }

    // And WHY. The reason is the only thing that separates «no pay_model rule matches this
    // man» from «two rules tied»; the first is a gap in configuration somebody can close, the
    // second is a conflict somebody must resolve.
    expect(bodyText(), 'the server said why it could not compute, and the screen dropped it').toMatch(
      /no pay_model rule resolves/,
    )
  })
})

// ── the re-open list ────────────────────────────────────────────────────────

describe('the empty re-open list is shown beside the source that produced it', () => {
  it('names `NoApprovals` and the phases that will fill it', async () => {
    serveSeededState()
    mount()
    await requestPreview()

    // PRD §5.2.2: «every touched approved day re-enters approval at its first station».
    // Approvals exist from phases 3 and 6; phase 2 ships the interface and the honest no-op.
    // An empty list ON ITS OWN reads as «nothing will re-open» — a promise. Beside its source
    // it reads as «nothing can be known yet», which is the true statement and the one the
    // person confirming the flip needs, because the flip is irreversible and the days it
    // touches are somebody's approved month.
    await waitFor(() =>
      expect(
        bodyText(),
        'the re-open list does not name `reopen_source` — an empty list without it is a promise ' +
          'the system cannot keep until phases 3 and 6',
      ).toContain('لا توجد محطات اعتماد'),
    )
    expect(bodyText(), 'the note does not say which phase brings approval stations').toMatch(
      /المرحلة (الثالثة|3)/,
    )
    expect(bodyText(), 'the note does not say which phase brings site sign-off').toMatch(
      /المرحلة (السادسة|6)/,
    )

    // The prototype states a REASON for the emptiness that no endpoint ever computed — it
    // derives one from a hard-coded «آخر يوم مُقفَل» of 2026-08-25. That sentence is a claim
    // about closed periods, made by a screen with no access to any.
    expect(
      bodyText(),
      'the screen still explains the empty list with the prototype’s invented closing date',
    ).not.toContain('الشهر المتأثر يقع بالكامل بعد آخر يوم مُقفَل')
  })

  it('renders the days a real source names, and drops NoApprovals when it is not the source', async () => {
    serveSeededState()
    const firstDay = `${PERIOD}-02`
    const secondDay = `${PERIOD}-03`
    previewQueue = [
      previewReport({
        reopen_source: 'ApprovalStations',
        reopen_days: [
          { employment_contract_id: CONTRACT_ID, date: firstDay, station: 'مهندس القسم' },
          { employment_contract_id: CONTRACT_ID, date: secondDay, station: 'مشرف الموقع' },
        ],
      }),
    ]
    mount()
    await requestPreview()

    // THE POSITIVE CONTROL for the case above: a screen with the empty state and the words
    // «NoApprovals» hard-coded into it passes that one and fails this one. Phase 2's server
    // always answers `NoApprovals` — `createApprovalReopenSource()` returns the no-op — so
    // what this proves is not that approvals exist, but that the screen is READING the field
    // instead of describing it.
    await waitFor(() =>
      expect(bodyText(), 'the re-open days the server listed are not on screen').toContain(
        displayed(firstDay),
      ),
    )
    expect(bodyText(), 'the second re-open day is missing').toContain(displayed(secondDay))
    expect(bodyText(), 'the station that approved the day is not named').toContain('مهندس القسم')
    expect(bodyText(), 'the source is still reported as the phase-2 no-op').not.toContain('لا توجد محطات اعتماد')
    expect(bodyText(), 'the source that produced this list is not named').toContain('محطات الاعتماد')
  })
})

// ── forward-only ────────────────────────────────────────────────────────────

describe('a flip is forward-only, and the server owns the calendar', () => {
  it('renders the 409 BackdatedFlip inline on the effective date', async () => {
    serveSeededState()
    mount()
    await requestPreview(YESTERDAY)

    // `assertForwardOnly()` compares against `today()` in ASIA/AMMAN. The browser's clock is
    // not that clock — a tablet in the field can be on any timezone, and any date — so the
    // refusal is the server's to make and the screen's to render. The prototype makes it
    // locally, from `const TODAY = '2026-08-26'`, and that constant is already in the past:
    // its date field's `min` now permits dates the API refuses, and its own inline error can
    // never fire for a date after it. A client-side hint is fine; a client-side ENFORCEMENT
    // rots on the day it is written.
    await waitFor(() =>
      expect(
        screen.getAllByText(backdatedFlip(YESTERDAY).message_ar).length,
        'the 409 came back and the user was not told what it said',
      ).toBeGreaterThan(0),
    )

    // On the field it is about, because the fix is a date (§5's E-3 bullet asks for the same
    // treatment of its own 409: *renders inline on the dates*).
    const dateField = fieldOf(fieldControl(/تاريخ السريان|تاريخ التطبيق/))
    expect(
      dateField.textContent ?? '',
      'the refusal is somewhere on the page but not on the field it is about',
    ).toMatch(/أقدم من اليوم|للأمام فقط/)

    // Nothing is previewed and nothing may be confirmed.
    expect(
      screen.queryAllByRole('button', { name: /تأكيد/ }),
      'a backdated flip was refused and the screen still offered to confirm it',
    ).toHaveLength(0)
    expect(confirmCalls(), 'a backdated flip reached the confirm endpoint').toHaveLength(0)
  })
})

// ── the confirm ─────────────────────────────────────────────────────────────

describe('the confirm carries the preview it was based on, and nothing else', () => {
  it('posts {preview_id, reason} with an Idempotency-Key, and restates none of the inputs', async () => {
    serveSeededState()
    mount()
    await requestPreview()
    confirmTheFlip()
    const post = await waitForConfirm()

    expect(post.path).toBe('/api/flips')
    expect(post.query.get('preview'), 'the confirm went out with the preview flag still on').not.toBe(
      'true',
    )
    expect(post.body?.['preview_id'], 'the confirm does not carry the preview it was shown').toBe(
      PREVIEW_ID,
    )
    expect(
      String(post.body?.['reason'] ?? '').trim().length,
      'the confirm went out with no reason — `rostering.flip.confirm` is sensitive and answers ' +
        '422 ReasonRequired (PD-44)',
    ).toBeGreaterThanOrEqual(3)
    expect(String(post.body?.['reason'] ?? '')).toContain(REASON)

    // `confirmFlipSchema` is TWO FIELDS, and the shortness is the point. Everything else —
    // scope, date, pattern, rule — is read off the stored `flip_preview`, so what is applied
    // is the picture the actor saw. A body that restates them invites a form to CHANGE one
    // between preview and confirm, which is precisely the state `PreviewStale` exists to make
    // impossible.
    expect(Object.keys(post.body ?? {}).sort()).toEqual(['preview_id', 'reason'])

    // CONVENTIONS §4: the confirm is the one route in this phase that carries a key, and
    // `flip.controller.ts` says so. A double tap on a tablet is not two flips.
    expect(idempotencyKeyOf(post), 'the confirm went out without an Idempotency-Key').toBeTruthy()

    // And what came back is what is shown — the event's own id, not a locally minted one.
    // `confirmFlip()` in the prototype builds `FLIP-2026-NNN` out of `seeded()` and a job
    // number; that string is a receipt for a transaction that never happened.
    await waitFor(() =>
      expect(bodyText(), 'the confirmed flip’s id is not on screen').toContain(FLIP_EVENT_ID),
    )
    expect(bodyText(), 'the screen is still minting its own flip reference').not.toMatch(
      /FLIP-2026-\d{3}/,
    )
  })

  it('confirms the SECOND preview after a re-preview, never the first', async () => {
    serveSeededState()
    previewQueue = [previewReport(), previewReport({ preview_id: PREVIEW_ID_2 })]
    mount()
    await requestPreview(NEXT_SUNDAY)

    backToEdit()
    await requestPreview(SUNDAY_AFTER)

    confirmTheFlip()
    const post = await waitForConfirm()

    // A preview id remembered from the first walk and posted after the inputs moved applies a
    // report that describes a different flip: another date, other transition days, other
    // hours. The server catches it — the stored report's `effective_from` is not the one the
    // actor last saw — but by then the screen has already told somebody the flip they are
    // confirming is the one on the page. `flip_preview` is a ROW per preview (PD-74) for
    // exactly this reason: the id is not a session, it is a specific computation.
    expect(
      post.body?.['preview_id'],
      'the confirm carried the first preview’s id after the flip was re-previewed',
    ).toBe(PREVIEW_ID_2)
    expect(confirmCalls(), 'the flip was confirmed more than once').toHaveLength(1)
  })

  it('sends the user back to re-preview on a 409 PreviewStale, and never retries the confirm', async () => {
    serveSeededState()
    serve('POST', /^\/api\/flips$/, { status: 409, body: previewStale(PREVIEW_ID) }, isConfirmCall)
    mount()
    await requestPreview()
    confirmTheFlip()
    await waitForConfirm()

    // A holiday inserted between the preview and the confirm changes المطلوب, and «applying
    // something other than what was previewed is worse than failing» (PD-40). The remedy is
    // NOT a retry — the same id will fail the same hash comparison for as long as the world
    // stays moved — it is a fresh walk over the world as it now stands. A screen that retries
    // teaches its users that the error is noise.
    await waitFor(() =>
      expect(
        screen.getAllByText(previewStale(PREVIEW_ID).message_ar).length,
        'the stale-preview refusal was never shown to the user',
      ).toBeGreaterThan(0),
    )
    expect(confirmCalls(), 'the screen retried the confirm with the stale preview id').toHaveLength(1)

    const previewsBefore = previewCalls().length
    fireEvent.click(
      actionButton(
        /معاينة/,
        'a stale preview leaves exactly one way forward, and the screen must offer it',
      ),
    )
    await waitFor(() =>
      expect(
        previewCalls().length,
        'the re-preview control did not ask the server for a new preview',
      ).toBeGreaterThan(previewsBefore),
    )
    expect(
      confirmCalls().filter((call) => call.body?.['preview_id'] === PREVIEW_ID),
      'the stale preview id was posted again',
    ).toHaveLength(1)
  })
})

// ── the flips already made ──────────────────────────────────────────────────

describe('the flips already confirmed come from the server', () => {
  it('lists GET /api/flips and re-reads it once a flip is confirmed', async () => {
    serveSeededState()
    mount()

    await waitFor(() =>
      expect(
        callsTo('GET', /^\/api\/flips$/).length,
        'R-6 never asked for GET /api/flips — the flips it has already made are invisible to it',
      ).toBeGreaterThan(0),
    )
    const firstListCall = callsTo('GET', /^\/api\/flips$/)[0]
    expect(firstListCall?.query.get('page')).toBe('1')
    expect(firstListCall?.query.get('limit')).toBe('50')

    // A flip is irreversible and its record is the only account of who decided what. The row
    // carries `authorised_role` and `reason` because six months later the question is not
    // «what is the roster» but «why was it changed».
    await waitFor(() =>
      expect(bodyText(), 'the past flip the server listed is not on screen').toContain(
        displayed(PAST_FLIP_DATE),
      ),
    )
    expect(bodyText(), 'the past flip’s reason is not shown').toContain(PAST_FLIP_REASON)

    const readsBefore = callsTo('GET', /^\/api\/flips$/).length
    await requestPreview()
    confirmTheFlip()
    await waitForConfirm()

    // The list is the source of truth, so the mutation invalidates it rather than pushing the
    // response into local state — otherwise the list on screen and the list on the server
    // drift the moment a second supervisor flips anything.
    await waitFor(() =>
      expect(
        callsTo('GET', /^\/api\/flips$/).length,
        'the flip list was not re-read after a flip was confirmed',
      ).toBeGreaterThan(readsBefore),
    )
  })
})

// ── DS-54: the tablet in the sun ────────────────────────────────────────────

describe('R-6 is the phase’s touch screen (DS-54)', () => {
  it('gives the confirm a ≥44 px target and the view a single primary action', async () => {
    serveSeededState()
    mount()
    await requestPreview()

    // DS-54: «أي شاشة لمشرف موقع أو مهندس قسم على تابلت لازم يكون فيها أهداف لمس ≥ 44px».
    // R-6 is the only screen in this phase whose `device` is `touch`, and the confirm is the
    // control that matters: it is irreversible, it is pressed with a thumb, and a mis-tap on
    // a 28-pixel button re-opens somebody's approved month.
    const confirm = actionButton(/تأكيد|تنفيذ القلب/, 'the confirm is the target DS-54 is about')
    const height = declaredTargetHeight(confirm)
    expect(
      height,
      'the confirm control declares no height at all — `Button touch` is what renders min-h-[44px]',
    ).not.toBeNull()
    expect(height ?? 0, `the confirm control is ${height}px — DS-54's floor is 44`).toBeGreaterThanOrEqual(
      TOUCH_MIN_PX,
    )

    const back = buttonIfPresent(/رجوع|تعديل/)
    if (back) {
      expect(
        declaredTargetHeight(back) ?? 0,
        'the way back off the preview is under the touch floor',
      ).toBeGreaterThanOrEqual(TOUCH_MIN_PX)
    }

    // DS-54's other half: lower density, larger type. `Page` takes it as `contentClass`.
    expect(
      document.querySelector('main')?.getAttribute('class') ?? '',
      'the touch screen is still rendering at desktop density',
    ).toMatch(/text-sm/)

    // One primary action per view. Two filled buttons on a confirmation screen is two things
    // that look like the decision, and only one of them is.
    const emphasised = screen.getAllByRole('button').filter(isEmphasised)
    expect(
      emphasised.map((button) => (button.textContent ?? '').trim().slice(0, 30)),
      'the preview offers more than one primary action',
    ).toHaveLength(1)
  })
})
