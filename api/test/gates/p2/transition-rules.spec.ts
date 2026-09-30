import { SCOPE_LEVELS, transitionDayParameters } from '@tajwal/contracts'
import type {
  BreakdownEntry,
  FlipEventRow,
  FlipPreviewInput,
  FlipPreviewReport,
  RequiredHoursResponse,
  RosterHoursResponse,
  TransitionDayPreview,
  TransitionDayRow,
  TransitionDayRule,
} from '@tajwal/contracts'
import type { Agent, Response } from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { today } from '../../../src/platform/time.js'
import {
  activateSeededRuleSet,
  fixtureId,
  seedDraftRuleSet,
  seedTemplates,
  target,
} from '../../fixtures/p0/index.js'
import {
  PHOSPHATE_BOUNDARY_DAY,
  PLAN_FROM,
  datesOf,
  isoWeekday,
  requiredSecondsOf,
  rosterSecondsOf,
  seedAssignmentFixture,
  seedContractFixture,
  seedCycleFixture,
  seedFlipEventFixture,
  seedOrgFixture,
  seedPatternFixture,
  seedShiftTypesFixture,
  weekdayMonth,
  type DaySpec,
  type PatternFixture,
  type ShiftTypesFixture,
} from '../../fixtures/p2/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * Phase-2 exit gate, gate.md §2 — `gates/p2/transition-rules.spec.ts`:
 *
 *   > `double_shift` → 18 h day (`outgoing 12 + incoming 6`, or as generated),
 *   > `day_kind = work`, an `over_16h` signal emitted for phase 3 and nothing blocked;
 *   > `enforced_rest` → 0 h, `day_kind = rest`; `split_at_handover` on an edge handover
 *   > (18:00) → whole transfer, `boundary_split = false`; the per-event rule overrides the
 *   > cycle default and the resolved `transition_day` rule, and the event records which was
 *   > applied
 *
 * THE FAILURE THIS IS ABOUT, in `requirements.md` §5 line 139 (FR-ROS-6b):
 *
 *   > Without this rule the flip silently produces either an 18-hour day or an unearned
 *   > المطلوب shortfall — the two ways the swapped rest day leaks money.
 *
 * Both leaks are the SAME day read two ways. «قلب الروستر» moves a man between blocks on a
 * date that belongs to two rosters at once, and the corpus had one cell for it: whatever
 * the month's stored المطلوب happened to say. So the eighteen-hour day was invisible to
 * payroll and the enforced rest was invisible to nobody except the man, who was paid for a
 * day the sheet still demanded. FR-ROS-6b's answer is that the day is DECIDED — one of
 * three named rules, chosen by somebody with the authority, recorded on the event — and
 * this file is that decision asserted three times over.
 *
 * ## The three rules, as DECISIONS.md fixes them
 *
 * `split_at_handover` (PD-69) splits ONE nominal day of the **OUTGOING** shift at **THAT
 * shift's own** handover moment — not the incoming shift's, as spec §2.3 writes. Morning
 * 06:00–18:00 @ 12:00 gives 21,600 + 21,600. An EDGE handover — evening 18:00–06:00 @
 * 18:00, where the handover is the window's own start — gives outgoing 0, incoming 43,200
 * and `boundary_split = false`: the whole day transfers. That is not a special case bolted
 * on; it is the same `boundarySplit()` arithmetic the generator applies at every block
 * boundary, and it is the entire reason Phosphate A1 and B1 hold all 58 six-hour Sundays
 * of 2026 while A2 and B2 hold none.
 *
 * `double_shift` (PD-70) is the OUTGOING **pattern's** day plus the INCOMING **pattern's**
 * day, each read from its own `pattern_day` — «or as generated», as gate.md puts it. Not
 * two nominal shifts: a pair of twelve-hour patterns defined that way would produce 24 h
 * and stop being «both rosters' claim on the same day». Here the outgoing pattern demands
 * 12 h on the flip date and the incoming pattern demands the arriving crew's boundary half
 * of 6 h, so the day is 43,200 + 21,600 = 64,800 s = 18 h, which is the number FR-ROS-6b
 * names out loud.
 *
 * `enforced_rest` is 0 s, `day_kind = 'rest'`, both halves 0 — and the month is therefore
 * the walk MINUS that day, which is asserted against the walk rather than against a
 * constant, so a projection that lost a different day cannot pass by arriving at the same
 * total.
 *
 * ## The two things that are easy to get wrong and are asserted here
 *
 * **The >16 h signal does not block.** `TransitionDayPreview.over_16h` is raised for phase
 * 3's FR-ATT-9 alert and the confirm succeeds anyway. A flip is a decision somebody with
 * the flip authority made, and an alert that blocks it is an alert that gets worked around
 * — by a hand-edited roster, off the record, which is the state this whole module exists to
 * end. So `over_16h` is asserted TRUE on the 18 h day and FALSE on the 12 h and the 0 h
 * ones — a flag that is always true tells phase 3 nothing — and the confirm is asserted to
 * have written its event, its override and its two segments regardless.
 *
 * **The precedence.** Spec §3's table: «every cohort with a cycle resolves exactly one
 * rule; the flip's per-event choice overrides the resolved default and records it». Two
 * contracts are built on ONE pair of patterns generated from ONE cycle whose
 * `transition_day_rule` is `enforced_rest`; the two flips differ in exactly one field of
 * one request body, and they come back 0 h and 18 h. That is what makes the precedence
 * assertable rather than asserted: neither level can be a constant, because the same world
 * answers twice.
 *
 * Both patterns hang off the same cycle deliberately. Spec §2.3 writes `resolve(rule or
 * cycle default)` without saying WHOSE cycle — the outgoing pattern's or the incoming's —
 * and a spec that picked one would be inventing the answer. With one cycle behind both,
 * the level is asserted and the open question is left open (reported in the handoff).
 *
 * The MIDDLE level — a `transition_day` rule resolved through the rules engine — is not
 * reachable from here, and the last case pins exactly why instead of leaving a hole: the
 * template `transitionDayParameters` admits `strategy: 'split_at_handover'` and nothing
 * else, so a rule cannot express either of the other two, and a rule that says
 * `split_at_handover` is indistinguishable from the schema's own default. That case FAILS
 * the day P2-T04 widens the enum, which is when the missing assertion becomes writable.
 *
 * Red until P2-T10: `POST /flips?preview=true`, `POST /flips`, `GET /flips/{id}`,
 * `GET /transition-days` and `GET /required-hours` all answer 404 today.
 *
 * Anchors: gate.md §2; spec §1.1, §1.3, §2.3, §2.4, §3, §4; DECISIONS.md PD-69, PD-70,
 * PD-71; requirements.md §5 lines 139 and 158; migration 0200
 * (`transition_day_override_halves_sum`), 0201; `packages/contracts/src/rostering/flip.ts`.
 */

// ------------------------------------------------------------------- the numbers

const HOUR = 3600

/** Phosphate morning and evening are both twelve-hour shifts (spec §1.1, migration 0200). */
const SHIFT_HOURS = 12
const FULL_DAY_SECONDS = SHIFT_HOURS * HOUR

/** The block-boundary half day — the 6 h Sunday, all 58 of them in the 2026 corpus. */
const HALF_DAY_SECONDS = 6 * HOUR

/** PD-70: the outgoing pattern's 12 h plus the incoming pattern's 6 h. FR-ROS-6b's «18h case». */
const DOUBLE_SHIFT_SECONDS = FULL_DAY_SECONDS + HALF_DAY_SECONDS

/** FR-ATT-9's threshold. Named so that 18 h clearing it and 12 h not is visible, not implied. */
const OVER_16H_SECONDS = 16 * HOUR

const FLIP_REASON = 'قلب روستر — نقل العامل بين الورديتين في منتصف الدورة'

// -------------------------------------------------------------------- the calendar

/**
 * A flip is forward-only from the edit day (spec §2.3, Asia/Amman), so the month is
 * DERIVED from the clock and never typed. A file that hard-coded a month would start
 * failing on `409 BackdatedFlip` the moment the calendar passed it, and the failure would
 * look exactly like a broken rule.
 */
const PERIOD = periodAfter(today())

/**
 * The transition date: the month's SECOND boundary Sunday.
 *
 * A Sunday because every block boundary in the Phosphate corpus is one
 * (`PHOSPHATE_BOUNDARY_DAY`), and the six-hour day this file leans on is the arriving
 * crew's half of exactly such a boundary. The second one rather than the first so there is
 * always at least a full week of the OUTGOING pattern ahead of it — a transition day on
 * the 1st would make «the walk minus that day» a walk over nothing.
 */
const EFFECTIVE_FROM = secondBoundaryDayOf(PERIOD)

/** The day after it, used only where a second, distinct date is needed. */
const DAY_AFTER = dayAfter(EFFECTIVE_FROM)

/** `yyyy-MM-dd` → the month after the one it falls in, as `yyyy-MM`. */
function periodAfter(date: string): string {
  const year = Number(date.slice(0, 4))
  const month = Number(date.slice(5, 7))
  return month === 12 ? `${year + 1}-01` : `${year}-${String(month + 1).padStart(2, '0')}`
}

function secondBoundaryDayOf(period: string): string {
  const boundaries = datesOf(period).filter(
    (date) => isoWeekday(date) === PHOSPHATE_BOUNDARY_DAY,
  )
  const second = boundaries[1]
  if (!second) throw new Error(`no second boundary weekday in ${period}`)
  return second
}

function dayAfter(date: string): string {
  const dates = datesOf(date.slice(0, 7))
  const next = dates[dates.indexOf(date) + 1]
  if (!next) throw new Error(`${date} is the last day of its month`)
  return next
}

// -------------------------------------------------------------------- day shapes

/** Every day of the month at the shift's own nominal length. No rest day to argue about. */
function uniformMonth(shiftTypeId: string): DaySpec[] {
  return weekdayMonth(PERIOD, { hours: SHIFT_HOURS, shiftTypeId })
}

/**
 * The same month with the ARRIVING crew's half of the boundary day on the flip date —
 * 6 h, `boundary_split = true`, `boundary_role = 'incoming'`, which is precisely what
 * `generate_boundary_day` emits at a morning block boundary (spec §2.1).
 *
 * This is the half `double_shift` adds to the outgoing pattern's full day.
 */
function withArrivingHalfDay(days: readonly DaySpec[], shiftTypeId: string): DaySpec[] {
  return days.map((day) =>
    day.date === EFFECTIVE_FROM
      ? {
          date: day.date,
          day_kind: 'work' as const,
          seconds: HALF_DAY_SECONDS,
          shift_type_id: shiftTypeId,
          boundary_split: true,
          boundary_role: 'incoming' as const,
        }
      : { ...day },
  )
}

// ---------------------------------------------------------------------- the world

type CaseWorld = {
  contractId: string
  personId: string
  outgoing: PatternFixture
  incoming: PatternFixture
}

type World = {
  agent: Agent
  shifts: ShiftTypesFixture
  /** Morning 06:00–18:00 @ 12:00 out, evening in. The 6 + 6 of PD-69. */
  split: CaseWorld
  /** Evening 12 h out, morning-boundary 6 h in. The 12 + 6 of PD-70. */
  double: CaseWorld
  /** Morning out, evening in — the shapes do not matter, the rule zeroes the day. */
  rest: CaseWorld
  /** Evening out, evening in: the SAME shift type, handed over on its own window edge. */
  edge: CaseWorld
  /** The cycle whose `transition_day_rule` is `enforced_rest`. */
  cycleId: string
  /** Flips WITHOUT naming a rule — takes the cycle's. */
  defaulted: CaseWorld
  /** Flips naming `double_shift` — beats the cycle's. Same patterns, same cycle. */
  overridden: CaseWorld
}

/**
 * One contract, one open-ended segment on the outgoing pattern, one incoming pattern to
 * flip onto. Patterns carry distinct codes because BR-14 keys identity on
 * `(code, site/department, period_start)` and two patterns of one month may not share one.
 */
async function buildCase(options: {
  n: number
  siteId: string
  departmentId: string
  outgoing: { code: string; nameAr: string; days: readonly DaySpec[] }
  incoming: { code: string; nameAr: string; days: readonly DaySpec[] }
}): Promise<CaseWorld> {
  const { n, siteId, departmentId } = options
  const contract = await seedContractFixture({ n, siteId, departmentId })
  const outgoing = await seedPatternFixture({
    n: n * 10 + 1,
    siteId,
    departmentId,
    code: options.outgoing.code,
    nameAr: options.outgoing.nameAr,
    days: options.outgoing.days,
  })
  const incoming = await seedPatternFixture({
    n: n * 10 + 2,
    siteId,
    departmentId,
    code: options.incoming.code,
    nameAr: options.incoming.nameAr,
    days: options.incoming.days,
  })
  await seedAssignmentFixture({
    n,
    employmentContractId: contract.id,
    rosterPatternId: outgoing.id,
  })
  return {
    contractId: contract.id,
    personId: contract.personId,
    outgoing,
    incoming,
  }
}

/**
 * The precedence world: TWO contracts, ONE pair of patterns, ONE cycle.
 *
 * The cycle's own rule is moved off the schema default with a direct UPDATE rather than a
 * fixture option, because `seedCycleFixture` writes `'split_at_handover'` unconditionally
 * and this file may not edit the fixture module. Moving it OFF the default is the point:
 * a cycle left at `split_at_handover` would resolve to the same answer whether the cycle
 * column was read or ignored.
 */
async function buildPrecedence(
  siteId: string,
  departmentId: string,
  shifts: ShiftTypesFixture,
): Promise<{ cycleId: string; defaulted: CaseWorld; overridden: CaseWorld }> {
  const cycles = await seedCycleFixture({ siteId, departmentId, shifts })
  const cycleId = cycles.fixedMorningId
  await ownerPool().query(
    "UPDATE cycle_definition SET transition_day_rule = 'enforced_rest' WHERE id = $1",
    [cycleId],
  )

  const outgoing = await seedPatternFixture({
    n: 51,
    siteId,
    departmentId,
    code: 'A3-OUT',
    nameAr: 'متقلب — الكتلة المسائية',
    days: uniformMonth(shifts.eveningId),
    generatedFromCycleId: cycleId,
    generatorVersion: 1,
    crewOffset: 0,
  })
  const incoming = await seedPatternFixture({
    n: 52,
    siteId,
    departmentId,
    code: 'B4-IN',
    nameAr: 'متقلب — الكتلة الصباحية',
    days: withArrivingHalfDay(uniformMonth(shifts.morningId), shifts.morningId),
    generatedFromCycleId: cycleId,
    generatorVersion: 1,
    crewOffset: 7,
  })

  const worlds: CaseWorld[] = []
  for (const n of [5, 6]) {
    const contract = await seedContractFixture({ n, siteId, departmentId })
    await seedAssignmentFixture({
      n,
      employmentContractId: contract.id,
      rosterPatternId: outgoing.id,
    })
    worlds.push({
      contractId: contract.id,
      personId: contract.personId,
      outgoing,
      incoming,
    })
  }

  const [defaulted, overridden] = worlds
  if (!defaulted || !overridden) throw new Error('buildPrecedence: two contracts expected')
  return { cycleId, defaulted, overridden }
}

async function buildWorld(app: TestApp): Promise<World> {
  const org = await seedOrgFixture()
  const shifts = await seedShiftTypesFixture()
  const siteId = org.siteId
  const departmentId = org.openDepartmentId

  const split = await buildCase({
    n: 1,
    siteId,
    departmentId,
    outgoing: { code: 'A1', nameAr: 'صباحي ثابت', days: uniformMonth(shifts.morningId) },
    incoming: { code: 'A2', nameAr: 'مسائي ثابت', days: uniformMonth(shifts.eveningId) },
  })
  const double = await buildCase({
    n: 2,
    siteId,
    departmentId,
    outgoing: { code: 'B2', nameAr: 'مسائي ثابت — مرآة', days: uniformMonth(shifts.eveningId) },
    incoming: {
      code: 'B1',
      nameAr: 'صباحي ثابت — مرآة',
      days: withArrivingHalfDay(uniformMonth(shifts.morningId), shifts.morningId),
    },
  })
  const rest = await buildCase({
    n: 3,
    siteId,
    departmentId,
    outgoing: { code: 'A4', nameAr: 'صباحي — قبل القلب', days: uniformMonth(shifts.morningId) },
    incoming: { code: 'B3', nameAr: 'مسائي — بعد القلب', days: uniformMonth(shifts.eveningId) },
  })
  const edge = await buildCase({
    n: 4,
    siteId,
    departmentId,
    // The SAME shift type on both sides, and it is the one handed over on its own window
    // edge. Nothing else distinguishes these two patterns, so the whole-day transfer can
    // only come from the handover moment.
    outgoing: { code: 'N-OUT', nameAr: 'مسائي — الطاقم المغادر', days: uniformMonth(shifts.eveningId) },
    incoming: { code: 'N-IN', nameAr: 'مسائي — الطاقم القادم', days: uniformMonth(shifts.eveningId) },
  })

  const precedence = await buildPrecedence(siteId, departmentId, shifts)
  const { agent } = await app.asStaff()

  return { agent, shifts, split, double, rest, edge, ...precedence }
}

// ------------------------------------------------------------------- the endpoints

function previewBody(world: CaseWorld, rule: TransitionDayRule | null): FlipPreviewInput {
  return {
    scope_kind: 'contract',
    scope_ref: world.contractId,
    effective_from: EFFECTIVE_FROM,
    new_pattern_id: world.incoming.id,
    transition_day_rule: rule,
    reason: FLIP_REASON,
    compensation_allowance_rule_id: null,
  }
}

/** `POST /flips?preview=true` — writes nothing and returns the report R-6 draws. */
async function takePreview(
  agent: Agent,
  world: CaseWorld,
  rule: TransitionDayRule | null,
): Promise<FlipPreviewReport> {
  const response = await agent.post('/api/flips?preview=true').send(previewBody(world, rule))
  expect(response.status, response.text).toBeLessThan(300)
  return response.body as FlipPreviewReport
}

/** The one transition day the preview holds for this contract. R-6 renders it per row. */
function transitionDayOf(report: FlipPreviewReport, world: CaseWorld): TransitionDayPreview {
  const day = report.transition_days.find(
    (row) => row.employment_contract_id === world.contractId,
  )
  expect(
    day,
    'a preview with no transition day for a contract in scope is a preview that shows the ' +
      'operator nothing to approve (spec §2.3)',
  ).toBeDefined()
  return day as TransitionDayPreview
}

/** `POST /flips` — the confirm. Its body is the preview's id and the reason, nothing else. */
function confirmFlip(agent: Agent, previewId: string): Promise<Response> {
  return agent.post('/api/flips').send({ preview_id: previewId, reason: FLIP_REASON })
}

type StoredOverride = {
  id: string
  date: string
  seconds: number
  day_kind: string
  rule_applied: string
  outgoing_pattern_id: string | null
  incoming_pattern_id: string
  outgoing_seconds: number
  incoming_seconds: number
  flip_event_id: string
}

async function storedOverrides(contractId: string): Promise<StoredOverride[]> {
  const { rows } = await ownerPool().query<StoredOverride>(
    `SELECT id, date::text AS date, seconds, day_kind, rule_applied, outgoing_pattern_id,
            incoming_pattern_id, outgoing_seconds, incoming_seconds, flip_event_id
       FROM transition_day_override
      WHERE employment_contract_id = $1
      ORDER BY date`,
    [contractId],
  )
  return rows
}

/** The one override the confirm wrote. Asserted to be one, because two is a different bug. */
async function theOverride(contractId: string): Promise<StoredOverride> {
  const rows = await storedOverrides(contractId)
  expect(
    rows.length,
    'a confirm writes EXACTLY ONE transition day per contract — none loses the day the flip ' +
      'was about, two makes the month depend on which one the walk reads first',
  ).toBe(1)
  return rows[0] as StoredOverride
}

type StoredEvent = {
  id: string
  transition_day_rule_applied: string
  effective_from: string
  scope_kind: string
  scope_ref: string
  new_pattern_id: string
}

async function theEvent(contractId: string): Promise<StoredEvent> {
  const { rows } = await ownerPool().query<StoredEvent>(
    `SELECT id, transition_day_rule_applied, effective_from::text AS effective_from,
            scope_kind, scope_ref, new_pattern_id
       FROM flip_event
      WHERE scope_kind = 'contract' AND scope_ref = $1
      ORDER BY decided_at`,
    [contractId],
  )
  expect(rows.length, 'one confirm, one flip event — the record of who decided what').toBe(1)
  return rows[0] as StoredEvent
}

async function countOf(sql: string, params: readonly unknown[] = []): Promise<number> {
  const { rows } = await ownerPool().query<{ count: string }>(sql, [...params])
  return Number(rows[0]?.count ?? '0')
}

/** Preview, confirm, and hand back everything the pair produced. */
async function flip(
  agent: Agent,
  world: CaseWorld,
  rule: TransitionDayRule | null,
): Promise<{
  report: FlipPreviewReport
  day: TransitionDayPreview
  confirmation: Response
  stored: StoredOverride
  event: StoredEvent
}> {
  const report = await takePreview(agent, world, rule)
  const day = transitionDayOf(report, world)
  const confirmation = await confirmFlip(agent, report.preview_id)
  expect(confirmation.status, confirmation.text).toBeLessThan(300)
  return {
    report,
    day,
    confirmation,
    stored: await theOverride(world.contractId),
    event: await theEvent(world.contractId),
  }
}

/**
 * Migration 0200's `transition_day_override_halves_sum`, read off the row that was
 * actually stored. Four rules write four different pairs of halves; the constraint is what
 * stops any of them quietly losing one of the two.
 */
function expectHalvesSum(stored: StoredOverride): void {
  expect(
    stored.outgoing_seconds + stored.incoming_seconds,
    'outgoing + incoming = seconds (`transition_day_override_halves_sum`): a transition day ' +
      'that does not sum to its own halves is a day that has already lost one of them, ' +
      'which is the v1.0 defect PRD §5.2.2 v1.1 added this table to end',
  ).toBe(stored.seconds)
}

/**
 * Both projection endpoints answer in the list envelope `{ rows, total_row_count, totals }`
 * — CONVENTIONS §4 and INV-9, and what `ProjectionService.requiredHours()` /
 * `.rosterHours()` declare (`Promise<ListResult<…>>`). A query naming one contract answers
 * with one row; the envelope is what lets the same endpoint answer for a department
 * without a second shape.
 *
 * PD-94 recorded this against `inv-22.spec.ts` and `projection-reads-override-first.spec.ts`
 * — the two files the T09 lane found reading the body flat. THIS FILE WAS A THIRD, and it
 * was missed, because on 3 Sep it was still red on a `/required-hours` that returned 404 and
 * the difference between «no route» and «wrong shape» is invisible from a 404. It surfaced
 * the moment P2-T10 made the flip work: four cases died on `undefined.find` and
 * `undefined.seconds` inside these two helpers, with the implementation entirely correct.
 * Corrected here in the same shape `required-hours-faces.spec.ts` already uses (P2-FIX-02).
 */
async function requiredOn(agent: Agent, contractId: string): Promise<RequiredHoursResponse> {
  const response = await agent.get(`/api/required-hours?contract=${contractId}&period=${PERIOD}`)
  expect(response.status, response.text).toBe(200)
  const body = response.body as { rows: RequiredHoursResponse[]; total_row_count: number }
  expect(body.total_row_count, 'one contract, one row — counted over the whole filtered set').toBe(1)
  const row = body.rows[0]
  expect(row, `no المطلوب row for ${contractId} in ${PERIOD}`).toBeDefined()
  return row!
}

async function rosterOn(agent: Agent, contractId: string): Promise<RosterHoursResponse> {
  const response = await agent.get(`/api/roster-hours?contract=${contractId}&period=${PERIOD}`)
  expect(response.status, response.text).toBe(200)
  const body = response.body as { rows: RosterHoursResponse[]; total_row_count: number }
  expect(body.total_row_count, 'one contract, one row — counted over the whole filtered set').toBe(1)
  const row = body.rows[0]
  expect(row, `no roster_hours row for ${contractId} in ${PERIOD}`).toBeDefined()
  return row!
}

function entryOn(breakdown: readonly BreakdownEntry[], date: string): BreakdownEntry {
  const entry = breakdown.find((row) => row.date === date)
  expect(
    entry,
    `the breakdown has no entry for ${date} — R-7's «لماذا هذا الرقم؟» cannot explain a day ` +
      'it does not mention, and the transition day is the one day it must',
  ).toBeDefined()
  return entry as BreakdownEntry
}

/** `GET /transition-days?contract=&period=` — R-11's read-only list. */
async function transitionDayRows(agent: Agent, contractId: string): Promise<TransitionDayRow[]> {
  const response = await agent.get(
    `/api/transition-days?contract=${contractId}&period=${PERIOD}`,
  )
  expect(response.status, response.text).toBe(200)
  return (response.body as { rows: TransitionDayRow[] }).rows
}

/**
 * An INSERT straight at the table, inside the transaction-local flag its trigger demands
 * (PD-65) — the same thing the flip service does. Returns the pg error code, or null when
 * the row went in.
 */
async function insertOverrideDirectly(values: {
  id: string
  contractId: string
  date: string
  seconds: number
  dayKind: string
  outgoingPatternId: string
  incomingPatternId: string
  outgoingSeconds: number
  incomingSeconds: number
  flipEventId: string
}): Promise<string | null> {
  const client = await ownerPool().connect()
  try {
    await client.query('BEGIN')
    await client.query("SELECT set_config('tajwal.flip_confirm', 'on', true)")
    await client.query(
      `INSERT INTO transition_day_override
         (id, employment_contract_id, date, seconds, day_kind, rule_applied,
          outgoing_pattern_id, incoming_pattern_id, outgoing_seconds, incoming_seconds,
          flip_event_id)
       VALUES ($1, $2, $3::date, $4, $5, 'split_at_handover', $6, $7, $8, $9, $10)`,
      [
        values.id,
        values.contractId,
        values.date,
        values.seconds,
        values.dayKind,
        values.outgoingPatternId,
        values.incomingPatternId,
        values.outgoingSeconds,
        values.incomingSeconds,
        values.flipEventId,
      ],
    )
    await client.query('COMMIT')
    return null
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    return (error as { code?: string }).code ?? 'unknown'
  } finally {
    client.release()
  }
}

// ------------------------------------------------------------------------- cases

describe('phase-2 gate · the three transition-day rules (FR-ROS-6b, PD-69, PD-70)', () => {
  let app: TestApp
  let world: World

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  beforeEach(async () => {
    // Built per TEST: `api/test/setup.ts` truncates in a `beforeEach` and `legal_entity` is
    // the only table that survives it.
    world = await buildWorld(app)
  })

  it('round-trips a real allowance rule ID through flip preview and confirmation (FR-PAY-14)', async () => {
    const { rows: patternRows } = await ownerPool().query<{ scope_site_id: string }>(
      'SELECT scope_site_id FROM roster_pattern WHERE id = $1',
      [world.split.outgoing.id],
    )
    const siteId = patternRows[0]?.scope_site_id
    if (!siteId) throw new Error('flip allowance witness: outgoing pattern has no site scope')

    const templates = await seedTemplates()
    const allowanceTemplate = templates.get('holiday_allowance')
    if (!allowanceTemplate) throw new Error('seedTemplates() seeded no holiday_allowance template')
    const { ruleIds } = await seedDraftRuleSet({
      rules: [
        {
          kind: 'holiday_allowance',
          targeting: target('site', 'eq', siteId),
          scopeLevel: SCOPE_LEVELS.site,
          templateId: allowanceTemplate.id,
        },
      ],
    })
    const allowanceRuleId = ruleIds[0]
    if (!allowanceRuleId) throw new Error('flip allowance witness: rule fixture is empty')

    const input = {
      ...previewBody(world.split, null),
      compensation_allowance_rule_id: allowanceRuleId,
    }
    const preview = await world.agent.post('/api/flips?preview=true').send(input)
    expect(preview.status, preview.text).toBeLessThan(300)

    const { rows: previewRows } = await ownerPool().query<{ compensation_allowance_rule_id: string | null }>(
      'SELECT compensation_allowance_rule_id FROM flip_preview WHERE id = $1',
      [preview.body.preview_id],
    )
    expect(previewRows[0]?.compensation_allowance_rule_id).toBe(allowanceRuleId)

    const confirmed = await confirmFlip(world.agent, preview.body.preview_id)
    expect(confirmed.status, confirmed.text).toBeLessThan(300)
    const { rows: eventRows } = await ownerPool().query<{ compensation_allowance_rule_id: string | null }>(
      `SELECT compensation_allowance_rule_id FROM flip_event
        WHERE scope_kind = 'contract' AND scope_ref = $1 AND effective_from = $2::date`,
      [world.split.contractId, EFFECTIVE_FROM],
    )
    expect(eventRows).toHaveLength(1)
    expect(eventRows[0]?.compensation_allowance_rule_id).toBe(allowanceRuleId)
  })

  it('stands on two shift types, one boundary Sunday and a month the flip is allowed to reach', async () => {
    const { rows } = await ownerPool().query<{
      id: string
      window_start: string
      window_end: string
      handover_moment: string | null
      nominal_seconds: number
    }>(
      `SELECT id, window_start::text AS window_start, window_end::text AS window_end,
              handover_moment::text AS handover_moment, nominal_seconds
         FROM shift_type WHERE id = ANY($1::text[])`,
      [[world.shifts.morningId, world.shifts.eveningId]],
    )
    const shifts = new Map(rows.map((row) => [row.id, row]))
    const morning = shifts.get(world.shifts.morningId)
    const evening = shifts.get(world.shifts.eveningId)

    expect(
      [morning?.window_start, morning?.window_end, morning?.handover_moment],
      'the morning shift hands over STRICTLY INSIDE its window, which is the only reason a ' +
        'transition day has two halves at all (FR-ROS-3a)',
    ).toEqual(['06:00:00', '18:00:00', '12:00:00'])
    expect(
      [evening?.window_start, evening?.window_end, evening?.handover_moment],
      'and the evening shift hands over ON ITS OWN WINDOW EDGE — 18:00 is where 18:00–06:00 ' +
        'starts — which is why A2 and B2 carry no six-hour day in the whole 2026 corpus',
    ).toEqual(['18:00:00', '06:00:00', '18:00:00'])
    expect(
      [morning?.nominal_seconds, evening?.nominal_seconds],
      'both are twelve-hour shifts, so every number below is a division of 43,200 s',
    ).toEqual([FULL_DAY_SECONDS, FULL_DAY_SECONDS])

    expect(
      isoWeekday(EFFECTIVE_FROM),
      'the transition date is a Sunday, like all 58 six-hour days in the corpus (PD-59)',
    ).toBe(PHOSPHATE_BOUNDARY_DAY)
    expect(
      EFFECTIVE_FROM >= today(),
      'a flip is forward-only from the edit day (spec §2.3); a spec whose date drifted into ' +
        'the past would fail on `BackdatedFlip` and look like a broken rule',
    ).toBe(true)
    expect(
      EFFECTIVE_FROM > `${PERIOD}-07`,
      'and it is the SECOND boundary Sunday, so a full week of the outgoing pattern precedes ' +
        'it — «the walk minus that day» has to be a walk over something',
    ).toBe(true)

    // The shapes PD-70's arithmetic reads. Both come from the pattern rows, not from the rule.
    const outgoingDay = world.double.outgoing.days.find((day) => day.date === EFFECTIVE_FROM)
    const incomingDay = world.double.incoming.days.find((day) => day.date === EFFECTIVE_FROM)
    expect(
      [outgoingDay?.day_kind, outgoingDay?.seconds],
      'the outgoing pattern demands a full twelve-hour day on the flip date',
    ).toEqual(['work', FULL_DAY_SECONDS])
    expect(
      [incomingDay?.day_kind, incomingDay?.seconds, incomingDay?.boundary_split],
      'and the incoming pattern demands the arriving crew\'s half of a block boundary — 6 h, ' +
        'split, exactly what the generator emits (spec §2.1)',
    ).toEqual(['work', HALF_DAY_SECONDS, true])
  })

  it('split_at_handover cuts one nominal day of the OUTGOING shift at its own handover: 6 + 6', async () => {
    const { day, stored } = await flip(world.agent, world.split, 'split_at_handover')

    expect(
      [day.rule_applied, day.day_kind, day.outgoing_seconds, day.incoming_seconds, day.seconds],
      'PD-69: the shift in progress on the flip day is the one being handed over, so the day ' +
        'is cut at the MORNING shift\'s 12:00 — 21,600 leaving and 21,600 arriving. Read as ' +
        'spec §2.3 writes it, at the incoming evening shift\'s 18:00, the outgoing half is 0 ' +
        'and G4\'s three numbers all fail together',
    ).toEqual(['split_at_handover', 'work', HALF_DAY_SECONDS, HALF_DAY_SECONDS, FULL_DAY_SECONDS])

    expect(
      [stored.rule_applied, stored.day_kind, stored.seconds],
      'and the row that was stored says the same thing the preview promised — the operator ' +
        'approved a picture, and the fact has to be that picture',
    ).toEqual(['split_at_handover', 'work', FULL_DAY_SECONDS])
    expect(
      [stored.outgoing_seconds, stored.incoming_seconds],
      'the 6 + 6 R-11 shows, and the outgoing half is the one v1.0 lost at every flip',
    ).toEqual([HALF_DAY_SECONDS, HALF_DAY_SECONDS])
    expect(
      [stored.outgoing_pattern_id, stored.incoming_pattern_id, stored.date],
      'both sides are named on the row: a transition day that cannot say which two rosters ' +
        'met on it cannot be explained to the man whose month it changed',
    ).toEqual([world.split.outgoing.id, world.split.incoming.id, EFFECTIVE_FROM])
    expectHalvesSum(stored)

    const required = await requiredOn(world.agent, world.split.contractId)
    const entry = entryOn(required.breakdown, EFFECTIVE_FROM)
    expect(
      [entry.source, entry.day_kind, entry.required_seconds],
      'the walk reads the override FIRST (spec §2.4) — the day is 12 h and it comes from the ' +
        'override, not from whichever segment happens to cover the date',
    ).toEqual(['override', 'work', FULL_DAY_SECONDS])
    expect(
      entry.boundary_split,
      'and the day IS split: two crews, two halves, which is what R-4 draws. This is the ' +
        'positive control for the edge case below — a `boundary_split` hard-coded false ' +
        'would pass there and fail here',
    ).toBe(true)
  })

  it('double_shift is the outgoing pattern\'s day plus the incoming pattern\'s: 12 h + 6 h = 18 h', async () => {
    const { day, stored } = await flip(world.agent, world.double, 'double_shift')

    expect(
      [day.rule_applied, day.day_kind, day.seconds],
      'FR-ROS-6b(a), «the 18h case»: both rosters keep their claim on the date and the man ' +
        'works both — 64,800 s, and a WORK day, because eighteen hours of work is not rest',
    ).toEqual(['double_shift', 'work', DOUBLE_SHIFT_SECONDS])
    expect(
      [day.outgoing_seconds, day.incoming_seconds],
      'PD-70: each half is read from its OWN `pattern_day` — 43,200 the outgoing pattern ' +
        'demanded plus 21,600 the incoming one did. Two NOMINAL shifts would give 86,400 for ' +
        'this pair and 24 h for a pair of twelve-hour patterns, which is not «both rosters\' ' +
        'claim on the same day» but an invented one',
    ).toEqual([FULL_DAY_SECONDS, HALF_DAY_SECONDS])

    expect(
      [stored.rule_applied, stored.day_kind, stored.seconds],
      'and the stored fact carries the 18 h day, so phase 5 pays what phase 2 decided',
    ).toEqual(['double_shift', 'work', DOUBLE_SHIFT_SECONDS])
    expect(
      [stored.outgoing_seconds, stored.incoming_seconds],
      'with both halves spelled out — the invoice and the payslip disagree about an 18 h day ' +
        'unless somebody can point at which roster asked for which twelve and which six',
    ).toEqual([FULL_DAY_SECONDS, HALF_DAY_SECONDS])
    expectHalvesSum(stored)

    const required = await requiredOn(world.agent, world.double.contractId)
    const entry = entryOn(required.breakdown, EFFECTIVE_FROM)
    expect(
      [entry.source, entry.day_kind, entry.required_seconds],
      'and المطلوب demands all eighteen of those hours on that date — an 18 h day the ' +
        'projection credits as 12 is the «unearned المطلوب shortfall» FR-ROS-6b names',
    ).toEqual(['override', 'work', DOUBLE_SHIFT_SECONDS])
  })

  it('raises the >16 h signal on the 18 h day and on nothing else, and confirms anyway', async () => {
    // Previews write nothing (spec §4), so all three are taken against one untouched world
    // and the flag is compared across them. A flag that is always true, or always false,
    // tells phase 3's FR-ATT-9 alert exactly as much as no flag at all.
    const eighteen = transitionDayOf(
      await takePreview(world.agent, world.double, 'double_shift'),
      world.double,
    )
    const twelve = transitionDayOf(
      await takePreview(world.agent, world.split, 'split_at_handover'),
      world.split,
    )
    const zero = transitionDayOf(
      await takePreview(world.agent, world.rest, 'enforced_rest'),
      world.rest,
    )

    expect(
      eighteen.seconds > OVER_16H_SECONDS,
      'eighteen hours clears FR-ATT-9\'s threshold — the premise the flag is about',
    ).toBe(true)
    expect(
      [eighteen.over_16h, twelve.over_16h, zero.over_16h],
      'the signal is raised for the 18 h day and for neither of the others: phase 3 reads it ' +
        'to alert, and an alert that fires on every flip is one nobody reads',
    ).toEqual([true, false, false])

    expect(
      await countOf('SELECT count(*)::text AS count FROM flip_event'),
      'and three previews have written nothing — «nothing is written» (spec §4)',
    ).toBe(0)

    // …and now the half that matters. FR-ATT-9 is alert-not-block (requirements.md §5 line
    // 158): the client's reality already includes 18 h and 22 h days, and a flip is a
    // decision somebody with the flip authority made. Blocking it here does not prevent the
    // 18 h day; it moves the 18 h day off the record, which is where it was.
    const report = await takePreview(world.agent, world.double, 'double_shift')
    const confirmation = await confirmFlip(world.agent, report.preview_id)
    expect(
      confirmation.status,
      'the confirm of an 18 h transition day SUCCEEDS — an alert that blocks a decision ' +
        'somebody had the authority to make is an alert that gets worked around, by a ' +
        'hand-edited roster nobody can audit',
    ).toBeLessThan(300)

    const stored = await theOverride(world.double.contractId)
    expect(
      [stored.seconds, stored.rule_applied],
      'and the day it wrote is the eighteen-hour one it warned about, unaltered',
    ).toEqual([DOUBLE_SHIFT_SECONDS, 'double_shift'])

    const segments = await ownerPool().query<{ valid_from: string; valid_to: string | null }>(
      `SELECT valid_from::text AS valid_from, valid_to::text AS valid_to
         FROM pattern_assignment
        WHERE employment_contract_id = $1
        ORDER BY valid_from`,
      [world.double.contractId],
    )
    expect(
      segments.rows.map((row) => [row.valid_from, row.valid_to]),
      'the flip completed: the outgoing segment closed at the flip date (exclusive) and the ' +
        'incoming one opened on it, open-ended (spec §2.3)',
    ).toEqual([
      // `PLAN_FROM` is where `seedAssignmentFixture` opens a segment: the man has been on
      // the outgoing pattern since the plan began, which is the ordinary case («يضل ماشي
      // عليه لحد ما أجي أغيّره», third meeting §3.1).
      [PLAN_FROM, EFFECTIVE_FROM],
      [EFFECTIVE_FROM, null],
    ])
  })

  it('enforced_rest writes 0 s on a rest day, and المطلوب is the walk minus that day', async () => {
    const { day, stored } = await flip(world.agent, world.rest, 'enforced_rest')

    expect(
      [day.rule_applied, day.day_kind, day.seconds, day.outgoing_seconds, day.incoming_seconds],
      'FR-ROS-6b(b): the man rests, so neither roster gets a half — 0 = 0 + 0, and a `rest` ' +
        'day, which is what `transition_day_override_rest_is_empty` also insists on',
    ).toEqual(['enforced_rest', 'rest', 0, 0, 0])
    expect(
      [stored.rule_applied, stored.day_kind, stored.seconds, stored.outgoing_seconds, stored.incoming_seconds],
      'and that is the row that was stored, not a row the walk has to infer a zero from',
    ).toEqual(['enforced_rest', 'rest', 0, 0, 0])
    expectHalvesSum(stored)

    // The walk, day by day, from the fixture's own day rows: the outgoing pattern up to the
    // flip date, the incoming pattern from it. Written as a walk rather than as a constant so
    // a projection that lost a DIFFERENT day cannot pass by landing on the same total.
    const before = world.rest.outgoing.days.filter((entry) => entry.date < EFFECTIVE_FROM)
    const after = world.rest.incoming.days.filter((entry) => entry.date > EFFECTIVE_FROM)
    const flipDay = world.rest.incoming.days.filter((entry) => entry.date === EFFECTIVE_FROM)

    const walkWithTheDay =
      requiredSecondsOf(before) + requiredSecondsOf(flipDay) + requiredSecondsOf(after)
    const walkWithoutIt = requiredSecondsOf(before) + requiredSecondsOf(after)
    expect(
      walkWithTheDay - walkWithoutIt,
      'the day the rule takes out is a full twelve-hour one — the incoming pattern\'s own ' +
        'claim on the date, which the segment-only walk would credit',
    ).toBe(FULL_DAY_SECONDS)

    const required = await requiredOn(world.agent, world.rest.contractId)
    expect(
      required.required.seconds,
      'المطلوب for the month is the walk MINUS that day: the man owes nothing for a day he ' +
        'was ordered to rest, and a projection that still demands twelve hours of him makes ' +
        'him look short by exactly one day every time the roster turns over',
    ).toBe(walkWithoutIt)
    expect(
      required.employed_days,
      'over the whole month — the contract was live every day of it, so the total is not a stub',
    ).toBe(datesOf(PERIOD).length)

    const entry = entryOn(required.breakdown, EFFECTIVE_FROM)
    expect(
      [entry.source, entry.day_kind, entry.required_seconds, entry.roster_seconds],
      'and the breakdown says WHY it is zero: the override, a rest day, nothing on either ' +
        'quantity. `source: segment` there would mean the walk read the pattern and got the ' +
        'right answer for the wrong reason',
    ).toEqual(['override', 'rest', 0, 0])

    const roster = await rosterOn(world.agent, world.rest.contractId)
    expect(
      roster.roster.seconds,
      '`roster_hours` loses it too — PRD-INV-22 separates the two quantities over PUBLIC ' +
        'HOLIDAYS, not over rest, and an enforced rest day is a day the pattern demanded nothing',
    ).toBe(rosterSecondsOf(before) + rosterSecondsOf(after))
  })

  it('split_at_handover on an EDGE handover transfers the whole day: 0 + 43,200, no split', async () => {
    const { day, stored } = await flip(world.agent, world.edge, 'split_at_handover')

    expect(
      [day.rule_applied, day.day_kind, day.seconds],
      'the same rule as the 6 + 6 above, and the same nominal twelve-hour day',
    ).toEqual(['split_at_handover', 'work', FULL_DAY_SECONDS])
    expect(
      [day.outgoing_seconds, day.incoming_seconds],
      'but the outgoing shift here is the evening one, handed over at 18:00 — where its own ' +
        'window STARTS. The leaving crew gets nothing and the arriving crew takes all 43,200: ' +
        'this is the whole reason Phosphate A2 and B2 have no six-hour day in 403 days while ' +
        'A1 and B1 have 58 each',
    ).toEqual([0, FULL_DAY_SECONDS])

    expect(
      [stored.outgoing_seconds, stored.incoming_seconds, stored.seconds],
      'and the stored row transfers the day whole',
    ).toEqual([0, FULL_DAY_SECONDS, FULL_DAY_SECONDS])
    expectHalvesSum(stored)

    const required = await requiredOn(world.agent, world.edge.contractId)
    const entry = entryOn(required.breakdown, EFFECTIVE_FROM)
    expect(
      entry.boundary_split,
      'and the day is NOT a split day: one crew worked it end to end, so R-4 must not draw ' +
        'it as two halves and the generator must not count it among the boundary days',
    ).toBe(false)
    expect(
      [entry.source, entry.required_seconds],
      'the full twelve hours still reach المطلوب, from the override — a whole transfer is ' +
        'not a lost day',
    ).toEqual(['override', FULL_DAY_SECONDS])

    const rows = await transitionDayRows(world.agent, world.edge.contractId)
    expect(
      rows.map((row) => [row.date, row.outgoing_seconds, row.incoming_seconds, row.rule_applied]),
      'R-11 shows the row, read-only and generated — the endpoint that returns it writes nothing',
    ).toEqual([[EFFECTIVE_FROM, 0, FULL_DAY_SECONDS, 'split_at_handover']])
  })

  it('takes the cycle\'s rule by default and the flip\'s own rule over it, and records which', async () => {
    // The premise. A cycle left at the schema default would resolve to the same answer
    // whether its column was read or ignored, so it is moved OFF the default first.
    const { rows: cycleRows } = await ownerPool().query<{ rule: string }>(
      'SELECT transition_day_rule AS rule FROM cycle_definition WHERE id = $1',
      [world.cycleId],
    )
    expect(
      cycleRows[0]?.rule,
      'the cycle declares `enforced_rest`, which is NOT the schema default — so a resolver ' +
        'that ignored the cycle and fell back to `split_at_handover` cannot pass this test',
    ).toBe('enforced_rest')

    const { rows: patternRows } = await ownerPool().query<{ cycle: string | null }>(
      `SELECT generated_from_cycle_id AS cycle FROM roster_pattern
        WHERE id = ANY($1::text[]) ORDER BY id`,
      [[world.defaulted.outgoing.id, world.defaulted.incoming.id].toSorted()],
    )
    expect(
      patternRows.map((row) => row.cycle),
      'BOTH patterns hang off that one cycle. Spec §2.3 writes `resolve(rule or cycle ' +
        'default)` without saying whose cycle — the outgoing pattern\'s or the incoming\'s — ' +
        'and this world answers the same either way, so the level is asserted without the ' +
        'open question being invented shut',
    ).toEqual([world.cycleId, world.cycleId])

    // Level 1: the flip names no rule.
    const defaulted = await flip(world.agent, world.defaulted, null)
    expect(
      [defaulted.day.rule_applied, defaulted.day.day_kind, defaulted.day.seconds],
      'a flip that names no rule takes the CYCLE\'s — «configured, never improvised» ' +
        '(FR-ROS-6b): the site that decided its crews rest on the turnover day decided it ' +
        'once, on the cycle, and not again on every flip',
    ).toEqual(['enforced_rest', 'rest', 0])

    // Level 3: the same world, the same patterns, the same date — one field different.
    const overridden = await flip(world.agent, world.overridden, 'double_shift')
    expect(
      [overridden.day.rule_applied, overridden.day.day_kind, overridden.day.seconds],
      'and a flip that names one takes ITS OWN, over the cycle\'s: 18 h where the cycle said ' +
        '0. The two requests differ in exactly one field, so neither answer can be a constant',
    ).toEqual(['double_shift', 'work', DOUBLE_SHIFT_SECONDS])

    // …and the answer survives the flip. In six months the question is not «what does the
    // cycle say now» — the cycle may have been edited twice since — but «what was applied
    // to this man on that day», and only the event and the override can answer it.
    expect(
      [defaulted.event.transition_day_rule_applied, overridden.event.transition_day_rule_applied],
      '`flip_event.transition_day_rule_applied` records WHICH rule was applied, per event. ' +
        'Without it the only record of a resolution is a cycle column anybody may since have ' +
        'changed, and the month becomes unexplainable',
    ).toEqual(['enforced_rest', 'double_shift'])
    expect(
      [defaulted.stored.rule_applied, defaulted.stored.seconds],
      'the override row carries it too, beside the seconds it produced',
    ).toEqual(['enforced_rest', 0])
    expect(
      [overridden.stored.rule_applied, overridden.stored.seconds],
      'for both contracts, on the same date, from the same pair of patterns',
    ).toEqual(['double_shift', DOUBLE_SHIFT_SECONDS])
    expect(
      [defaulted.report.transition_day_rule_applied, overridden.report.transition_day_rule_applied],
      'and the PREVIEW said so before either was confirmed — R-6 pre-fills the rule from the ' +
        'cycle and the operator has to see which one he is about to apply',
    ).toEqual(['enforced_rest', 'double_shift'])

    const overRead = await world.agent.get(`/api/flips/${overridden.event.id}`)
    expect(overRead.status, overRead.text).toBe(200)
    expect(
      (overRead.body as FlipEventRow).transition_day_rule_applied,
      'and it reads back over the wire on `GET /flips/{id}` — the answer has to survive the ' +
        'flip for the person asking six months later, not just reach the database',
    ).toBe('double_shift')

    const rows = await transitionDayRows(world.agent, world.defaulted.contractId)
    expect(
      rows.map((row) => [row.date, row.rule_applied, row.seconds]),
      'R-11 names the rule on the row it renders, so «why is this day zero» has an answer ' +
        'on the screen that shows the zero',
    ).toEqual([[EFFECTIVE_FROM, 'enforced_rest', 0]])
  })

  it('the widened template lets a `transition_day` RULE supply the middle precedence level', async () => {
    // THE TRIPWIRE FIRED. This test used to assert that `transitionDayParameters` refused
    // `double_shift` and `enforced_rest` — true only while the enum held one member, and
    // its own text said so: «When P2-T04 widens this enum THIS TEST FAILS — and whoever
    // widens it writes the level the case above is missing». PD-81 widened it to all three
    // rules, so the refusal below is what changed, and this is that missing level, written.
    const accepted = transitionDayParameters.safeParse({ enabled: true, strategy: 'double_shift' })
    expect(
      accepted.success,
      'the template now accepts every rule this kind ships in phase 2 (PD-81) — a rule ' +
        'whose parameter can only say what the code already does by default configures ' +
        'nothing, which is exactly what the one-member enum did',
    ).toBe(true)

    // The premise: a `transition_day` RULE, resolved through kernel/rules for the outgoing
    // contract's own vector, at SITE scope — targeting the same site `world.defaulted` and
    // `world.overridden` already stand on, so a third contract on the SAME cycle-generated
    // pair inherits it without a fixture change.
    const { rows: patternScope } = await ownerPool().query<{
      scope_site_id: string
      scope_department_id: string | null
    }>('SELECT scope_site_id, scope_department_id FROM roster_pattern WHERE id = $1', [
      world.defaulted.outgoing.id,
    ])
    const scope = patternScope[0]
    if (!scope) throw new Error('world.defaulted.outgoing has no roster_pattern row')

    const templates = await seedTemplates()
    const transitionTemplate = templates.get('transition_day')
    if (!transitionTemplate) throw new Error('seedTemplates() seeded no transition_day template')

    const { id: ruleSetId } = await seedDraftRuleSet({
      rules: [
        {
          kind: 'transition_day',
          targeting: target('site', 'eq', scope.scope_site_id),
          scopeLevel: SCOPE_LEVELS.site,
          templateId: transitionTemplate.id,
          parameters: { enabled: true, strategy: 'double_shift' },
        },
      ],
    })
    await activateSeededRuleSet(ruleSetId, { effectiveFrom: '2020-01-01' })

    // A THIRD contract on `world.defaulted`'s own outgoing/incoming pair. The cycle behind
    // them still says `enforced_rest` (unmoved from the precedence case above) — so a rule
    // applied here that is neither `enforced_rest` nor the schema's own `split_at_handover`
    // default can only have come from the rule just seeded.
    const engineContract = await seedContractFixture({
      n: 60,
      siteId: scope.scope_site_id,
      departmentId: scope.scope_department_id,
    })
    await seedAssignmentFixture({
      n: 60,
      employmentContractId: engineContract.id,
      rosterPatternId: world.defaulted.outgoing.id,
    })
    const engineWorld: CaseWorld = {
      contractId: engineContract.id,
      personId: engineContract.personId,
      outgoing: world.defaulted.outgoing,
      incoming: world.defaulted.incoming,
    }

    // The flip names no rule — exactly `world.defaulted`'s own request shape (level 1
    // silent). Only levels 2 and 3 can answer, and they now disagree: the cycle still says
    // `enforced_rest`, the engine rule says `double_shift`.
    const resolved = await flip(world.agent, engineWorld, null)
    expect(
      [resolved.day.rule_applied, resolved.day.day_kind, resolved.day.seconds],
      'the `transition_day` RULE (site-scoped, `strategy: double_shift`) outranks the ' +
        "cycle's own `enforced_rest` — the level spec §3 names between the per-event " +
        "override and the cycle default, reachable now that the template's strategy enum " +
        'says more than the schema default',
    ).toEqual(['double_shift', 'work', DOUBLE_SHIFT_SECONDS])
    expect(
      resolved.event.transition_day_rule_applied,
      'and the event records WHICH level answered, the same as it does for the per-event ' +
        'override above — a resolution nobody can see after the fact is not a resolution',
    ).toBe('double_shift')
    expect(
      [resolved.stored.rule_applied, resolved.stored.seconds],
      'the stored row carries it too',
    ).toEqual(['double_shift', DOUBLE_SHIFT_SECONDS])
  })

  it('refuses a transition day whose halves do not sum to its seconds', async () => {
    // The four rules above each produced a pair of halves that summed. That they summed is
    // only evidence about the four expected numbers unless the constraint is shown to be
    // live — so it is attempted, with a control beside it.
    const event = await seedFlipEventFixture({
      n: 9,
      effectiveFrom: EFFECTIVE_FROM,
      scopeRef: world.split.contractId,
      newPatternId: world.split.incoming.id,
    })
    const common = {
      contractId: world.split.contractId,
      dayKind: 'work',
      outgoingPatternId: world.split.outgoing.id,
      incomingPatternId: world.split.incoming.id,
      flipEventId: event.id,
    }

    const honest = await insertOverrideDirectly({
      ...common,
      id: fixtureId('TDAY', 900),
      date: EFFECTIVE_FROM,
      seconds: FULL_DAY_SECONDS,
      outgoingSeconds: HALF_DAY_SECONDS,
      incomingSeconds: HALF_DAY_SECONDS,
    })
    expect(
      honest,
      'a 6 + 6 = 12 row goes in — the control, so the refusal below is about the arithmetic ' +
        'and not about the trigger, the grants or a mistyped column',
    ).toBeNull()

    const dishonest = await insertOverrideDirectly({
      ...common,
      id: fixtureId('TDAY', 901),
      // A different date: `transition_day_override_one_per_day` would otherwise refuse this
      // row first, with 23505, and the CHECK would never be reached.
      date: DAY_AFTER,
      seconds: DOUBLE_SHIFT_SECONDS,
      outgoingSeconds: HALF_DAY_SECONDS,
      incomingSeconds: HALF_DAY_SECONDS,
    })
    expect(
      dishonest,
      '23514: a day claiming eighteen hours out of two six-hour halves is refused by the ' +
        'database, not by a service somebody can route around. This is the constraint the ' +
        'four rules above are asserted against — «the CHECK that they sum to `seconds` is ' +
        'what stops a transition day quietly losing half of itself» (migration 0200)',
    ).toBe('23514')

    expect(
      await countOf(
        'SELECT count(*)::text AS count FROM transition_day_override WHERE employment_contract_id = $1',
        [world.split.contractId],
      ),
      'and the refused row is not there — one honest row, no half-written second one',
    ).toBe(1)
  })
})
