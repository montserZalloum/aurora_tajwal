import {
  DOMAIN_ERROR_CODES,
  type ErrorEnvelope,
  type FlipEventRow,
  type FlipPreviewReport,
  flipPreviewReportSchema,
  type RequiredHoursResponse,
  type TransitionDayRow,
} from '@tajwal/contracts'
import type { Agent, Response } from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { allowedPermissions } from '../../authz/matrix.js'
import { fixtureId, seedUser } from '../../fixtures/p0/index.js'
import type { OrgFixture } from '../../fixtures/p1/index.js'
import {
  PLAN_FROM,
  datesOf,
  phosphateSecondsOn,
  seedAssignmentFixture,
  seedContractFixture,
  seedOrgFixture,
  seedPatternFixture,
  seedShiftTypesFixture,
  type DaySpec,
  type PatternFixture,
  type ShiftTypesFixture,
} from '../../fixtures/p2/index.js'
import { ownerPool } from '../../setup.js'
import { seedAccountingPeriodFixture } from '../../fixtures/p5/index.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * Phase-2 exit gate, `gate.md` §2 — `gates/p2/g4-single-employee-midmonth-flip.spec.ts`:
 *
 *   > one contract on A1 (morning, 06:00–18:00 @ 12:00) flipped to A2 (evening) effective
 *   > Sunday 2026-06-14 with `split_at_handover`: preview returns cut-over
 *   > `2026-06-14 12:00`, transition day `6 h outgoing + 6 h incoming = 12 h`, Δالمطلوب per
 *   > month, Δ`roster_hours`, an indicative pay delta labelled `indicative`, an empty
 *   > re-open list from current approval instances; confirm closes the A1 segment at the 14th
 *   > (exclusive), opens A2 from the 14th, writes exactly one `transition_day_override` row
 *   > with `outgoing_seconds = 21600`, records the `flip_event` with `preview_report`;
 *   > **المطلوب for June includes the outgoing 21,600 s** (asserted as: June المطلوب = walk
 *   > without the override + 21,600); R-11's endpoint returns the row; the
 *   > `ApprovalReopenSource` double was called with the contract and the range from the
 *   > 14th; running the same confirm twice with the same idempotency key is a no-op
 *
 * This is the phase's headline and the PRD's own sentence: «قلب الروستر يجب أن يصبح حدثاً
 * غير حدث» — the roster flip has to become a non-event. It is a non-event only if the man
 * whose roster turned over on the 14th is paid for the morning he actually worked.
 *
 * THE CORPUS FAILURE THIS FILE IS ABOUT. `pattern_assignment` gives each date to exactly
 * ONE segment (the `EXCLUDE` of migration 0200), and confirm closes A1 at the 14th
 * EXCLUSIVE and opens A2 from the 14th — so the segment covering 2026-06-14 is A2. In the
 * committed fixture A2 RESTS that day: it has no six-hour day in the whole 403-day plan and
 * the 14th falls between its evening blocks. A walk that reads only the covering segment
 * therefore credits the transition day with ZERO, and the six hours the man worked from
 * 06:00 to the handover at 12:00 vanish from المطلوب in the month they were worked, with
 * nothing anywhere saying they were dropped. That is why `transition_day_override` exists,
 * why both projections read it FIRST, and why this file asserts the arithmetic on both
 * sides of the override rather than only the number the endpoint happens to return.
 *
 * THE ARITHMETIC, every figure from `api/test/fixtures/p2/phosphate-roster-2026.json`
 * (`phosphateSecondsOn`), never from the generator and never from an implementation:
 *
 *   2026-06-14 is a Sunday. A1's own value that day is 6 h (the outgoing half of its own
 *   block boundary); A2's is 0 h.
 *   A1's June days BEFORE the 14th ....................  78 h = 280,800 s
 *   A2's June days AFTER  the 14th ....................  84 h = 302,400 s
 *   the transition day, `split_at_handover` (PD-69) ...  12 h =  43,200 s
 *       ONE nominal day of the OUTGOING shift split at ITS OWN handover: A1 is the morning
 *       06:00–18:00 @ 12:00, so outgoing = 21,600 s, incoming = 21,600 s, cut-over 12:00.
 *   ------------------------------------------------------------------
 *   June المطلوب AFTER the flip = 78 + 12 + 84 = 174 h = 626,400 s
 *   the naive segment-only walk = 78 +  0 + 84 = 162 h = 583,200 s
 *
 *   A1 alone would have given June = 168 h; A2 alone would have given 168 h too. 174 is
 *   larger than either, and that is not an error: the man worked one shift on a day both
 *   rosters had claims on, and only the transition day can hold it.
 *
 * `gate.md`'s «+21,600» names the OUTGOING half. The full difference between the two walks
 * is 43,200 s, because the naive walk loses BOTH halves — the incoming half too, since A2
 * rests the 14th. Per DECISIONS.md PD-71 this file asserts BOTH numbers rather than either
 * alone, so the arithmetic cannot be read two ways again.
 *
 * A1 and A2 are AUTHORED here from the committed fixture's seconds vector, not generated
 * from the cycle, for the reason `api/test/fixtures/p2/index.ts` gives in its header: a
 * generator defect must not be able to make G4 pass or fail. The shift type on each day is
 * load-bearing — A1's work days carry the morning shift id and A2's the evening — because
 * PD-69's split is computed from the OUTGOING shift's window and handover, and a day with
 * no shift type has no handover to split at.
 *
 * THE CLOCK. FR-ROS-6 makes the flip forward-only from the edit day in Asia/Amman, and
 * `gate.md` fixes the effective date at 2026-06-14 — a date the wall clock has passed. So
 * the file freezes `Date` at 2026-06-10, four days before the flip, which is the world
 * `gate.md` §3.6 describes («flip that employee from A1 to A2 effective next Sunday»).
 * Only `Date` is faked; timers are real, so the driver and the framework are untouched.
 * This works if and only if P2-T10 reads today through `api/src/platform/time.ts`
 * (`today()` / an injected `Clock`) rather than through SQL `CURRENT_DATE` — which
 * CONVENTIONS §3 already requires, and which `flip-forward-only-and-role.spec.ts` needs
 * for the same reason.
 *
 * Red until P2-T10 (`flip/{preview,confirm,transition}.ts` and the three `/flips`
 * endpoints); the projection assertions additionally need P2-T09.
 */

// ------------------------------------------------------------------ the world

/** The month the whole case lives in. */
const PERIOD = '2026-06'
const PERIOD_START = '2026-06-01'

/** The first day NOT in the period — `[from, to)`, as everywhere else. */
const PERIOD_END = '2026-07-01'

/** Sunday. The roster turns over on it, and A1 works its morning half. */
const FLIP_ON = '2026-06-14'

/** «today» while this file runs: four days before the flip, so it is forward-only. */
const EDIT_DAY_INSTANT = '2026-06-10T06:00:00Z' // 09:00 in Asia/Amman

/** The morning shift's handover. PD-69: the OUTGOING shift's own moment, not the incoming's. */
const CUTOVER = '12:00'

const HOUR = 3600

// ------------------------------------------------------- the golden numbers
//
// Every one of these is the committed fixture's, and `describe('the golden numbers')`
// below re-derives each from `phosphateSecondsOn` so a typo here cannot survive a run.

/** A1's June 2026 total — the fixture's monthly table, June: 168 h. */
const A1_JUNE = 168 * HOUR // 604,800

/** A2's June 2026 total. The same 168 h by a different route: no six-hour day, seven blocks. */
const A2_JUNE = 168 * HOUR // 604,800

/** A1's 1–13 June: 6 h on Sunday the 7th plus 12 h on the 8th–13th. */
const A1_BEFORE_THE_14TH = 78 * HOUR // 280,800

/** A2's 15–30 June: 12 h on the 21st–27th. It rests the 28th and everything before the 21st. */
const A2_AFTER_THE_14TH = 84 * HOUR // 302,400

/** The morning shift 06:00–18:00 split at 12:00: worked to the handover, and handed over. */
const OUTGOING_SECONDS = 6 * HOUR // 21,600
const INCOMING_SECONDS = 6 * HOUR // 21,600
const TRANSITION_DAY_SECONDS = 12 * HOUR // 43,200

/** 78 + 12 + 84. The number the endpoint must return. */
const JUNE_AFTER_THE_FLIP = 174 * HOUR // 626,400

/** 78 + 0 + 84. What a walk that never reads the override produces. */
const JUNE_WITHOUT_THE_OVERRIDE = 162 * HOUR // 583,200

const FLIP_REASON = 'نقل العامل من الوردية الصباحية A1 إلى المسائية A2 بطلب موقع الفوسفات'

/** One key, one flip — the same key a tablet would re-send after a timeout. */
const CONFIRM_KEY = '01JAG4FL0PC0NF0RMKEY000001'

type World = {
  org: OrgFixture
  shifts: ShiftTypesFixture
  contractId: string
  personId: string
  departmentId: string | null
  /** The outgoing pattern: Phosphate A1, fixed morning, crew offset 0. */
  a1: PatternFixture
  /** The incoming pattern: Phosphate A2, fixed evening. It RESTS 2026-06-14. */
  a2: PatternFixture
  a1SegmentId: string
  /** The configured flip authority (authz matrix: `rostering.flip.confirm`). */
  actorId: string
  agent: Agent
}

/**
 * One month of `pattern_day` rows transcribed from the corpus vector.
 *
 * A number is worked seconds and carries the pattern's shift type; a zero is a blank rest
 * cell and carries none. `boundary_split` is left false the way `corpusMonth()` leaves it —
 * the fixture holds seconds, not block roles, and inventing a role here would be this
 * spec deciding a fact the corpus does not state.
 */
function phosphateDays(code: 'A1' | 'A2', period: string, shiftTypeId: string): DaySpec[] {
  return datesOf(period).map((date): DaySpec => {
    const seconds = phosphateSecondsOn(code, date)
    if (seconds === undefined) {
      throw new Error(`the committed fixture has no ${code} column for ${date}`)
    }
    return seconds === 0
      ? { date, day_kind: 'rest', seconds: 0, shift_type_id: null }
      : { date, day_kind: 'work', seconds, shift_type_id: shiftTypeId }
  })
}

/** Σ of the fixture's own seconds for one pattern over a set of dates. */
function fixtureSeconds(code: 'A1' | 'A2', dates: readonly string[]): number {
  return dates.reduce((sum, date) => sum + (phosphateSecondsOn(code, date) ?? 0), 0)
}

async function buildWorld(app: TestApp): Promise<World> {
  const org = await seedOrgFixture()
  const shifts = await seedShiftTypesFixture()

  const contract = await seedContractFixture({
    n: 1,
    attendanceType: 'شفتات',
    effectiveFrom: PLAN_FROM,
  })

  const a1 = await seedPatternFixture({
    n: 1,
    code: 'A1',
    nameAr: 'الفوسفات A1 — صباحي ثابت',
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    periodKind: 'monthly_slice',
    days: phosphateDays('A1', PERIOD, shifts.morningId),
  })
  const a2 = await seedPatternFixture({
    n: 2,
    code: 'A2',
    nameAr: 'الفوسفات A2 — مسائي ثابت',
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    periodKind: 'monthly_slice',
    days: phosphateDays('A2', PERIOD, shifts.eveningId),
  })

  // Open-ended, which is what the customer said the normal case is: «يضل ماشي عليه لحد ما
  // أجي أغيّره». It is also what makes the flip's first act — closing it at the 14th —
  // a real close rather than a no-op on an already-bounded segment.
  const segment = await seedAssignmentFixture({
    n: 1,
    employmentContractId: contract.id,
    rosterPatternId: a1.id,
    validFrom: PLAN_FROM,
    validTo: null,
    reason: 'إسناد أولي عند المباشرة — الفوسفات A1',
  })

  // The shipped flip authority (`matrix.ts`: `rostering.flip.confirm` is allow for
  // super_admin and project_manager only). Seeded with the role's OWN permission set
  // rather than through `app.asStaff()`, so the actor recorded on the event and on the
  // audit row is a man who was actually authorised to do this rather than one who held
  // every permission in the catalogue.
  const account = await seedUser({
    id: fixtureId('USERG4PM', 1),
    login: 'g4-project-manager',
    realm: 'staff',
    roles: [{ code: 'project_manager', permissions: [...allowedPermissions('project_manager')] }],
    scopes: [{ kind: 'legal_entity', ref: org.legalEntityId }],
  })

  return {
    org,
    shifts,
    contractId: contract.id,
    personId: contract.personId,
    departmentId: contract.departmentId,
    a1,
    a2,
    a1SegmentId: segment.id,
    actorId: account.id,
    agent: await app.as(account.id),
  }
}

// ----------------------------------------------------------------- the calls

function previewBody(world: World): Record<string, unknown> {
  return {
    scope_kind: 'contract',
    scope_ref: world.contractId,
    effective_from: FLIP_ON,
    new_pattern_id: world.a2.id,
    transition_day_rule: 'split_at_handover',
    reason: FLIP_REASON,
  }
}

async function postPreview(world: World): Promise<Response> {
  const response = await world.agent.post('/api/flips?preview=true').send(previewBody(world))
  if (response.status < 300) flipPreviewReportSchema.parse(response.body)
  return response
}

async function postConfirm(
  world: World,
  previewId: string,
  options: { reason?: string; key?: string } = {},
): Promise<Response> {
  return await world.agent
    .post('/api/flips')
    .set('Idempotency-Key', options.key ?? CONFIRM_KEY)
    .send({ preview_id: previewId, reason: options.reason ?? FLIP_REASON })
}

/** Preview then confirm, asserting each answered, and hand both back. */
async function flipThrough(
  world: World,
): Promise<{ preview: FlipPreviewReport; event: FlipEventRow }> {
  const previewed = await postPreview(world)
  expect(previewed.status, previewed.text).toBeLessThan(300)
  const preview = previewed.body as FlipPreviewReport

  const confirmation = await postConfirm(world, preview.preview_id)
  expect(confirmation.status, confirmation.text).toBeLessThan(300)
  return { preview, event: confirmation.body as FlipEventRow }
}

// ------------------------------------------------------------- reading back

/**
 * `GET /required-hours` answers in the list envelope `{ rows, total_row_count, totals }` —
 * CONVENTIONS §4 and INV-9, and what `ProjectionService.requiredHours()` declares
 * (`Promise<ListResult<RequiredHoursResponse>>`). A query naming one contract answers with
 * one row; the envelope is what lets the same endpoint answer for a department without a
 * second shape.
 *
 * PD-94 recorded this against `inv-22.spec.ts` and `projection-reads-override-first.spec.ts`.
 * THIS FILE AND `transition-rules.spec.ts` WERE TWO MORE, and both were missed — on 3 Sep
 * they were still red on a `/required-hours` that returned 404, and the difference between
 * «no route» and «wrong shape» is invisible from a 404. It surfaced the moment P2-T10 made
 * the flip work: THE HEADLINE CASE OF THE PHASE GATE died on `undefined.seconds` with the
 * implementation entirely correct (P2-FIX-02).
 */
function requiredRowOf(response: Response): RequiredHoursResponse {
  const body = response.body as { rows: RequiredHoursResponse[]; total_row_count: number }
  expect(body.total_row_count, 'one contract, one row — counted over the whole filtered set').toBe(1)
  const row = body.rows[0]
  expect(row, 'no المطلوب row came back for the flipped contract').toBeDefined()
  return row!
}

async function countOf(sql: string, params: readonly unknown[] = []): Promise<number> {
  const { rows } = await ownerPool().query<{ count: string }>(sql, [...params])
  return Number(rows[0]?.count ?? '0')
}

type Counts = { segments: number; overrides: number; events: number }

async function countsFor(contractId: string): Promise<Counts> {
  return {
    segments: await countOf(
      'SELECT count(*)::text AS count FROM pattern_assignment WHERE employment_contract_id = $1',
      [contractId],
    ),
    overrides: await countOf(
      'SELECT count(*)::text AS count FROM transition_day_override WHERE employment_contract_id = $1',
      [contractId],
    ),
    events: await countOf('SELECT count(*)::text AS count FROM flip_event'),
  }
}

type SegmentRow = {
  id: string
  roster_pattern_id: string
  valid_from: string
  valid_to: string | null
  flip_event_id: string | null
  department_id: string | null
}

async function segmentsOf(contractId: string): Promise<SegmentRow[]> {
  const { rows } = await ownerPool().query<SegmentRow>(
    `SELECT id, roster_pattern_id, valid_from::text AS valid_from, valid_to::text AS valid_to,
            flip_event_id, department_id
       FROM pattern_assignment
      WHERE employment_contract_id = $1
      ORDER BY valid_from`,
    [contractId],
  )
  return rows
}

type OverrideRow = {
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

async function overridesOf(contractId: string): Promise<OverrideRow[]> {
  const { rows } = await ownerPool().query<OverrideRow>(
    `SELECT id, date::text AS date, seconds, day_kind, rule_applied, outgoing_pattern_id,
            incoming_pattern_id, outgoing_seconds, incoming_seconds, flip_event_id
       FROM transition_day_override
      WHERE employment_contract_id = $1
      ORDER BY date`,
    [contractId],
  )
  return rows
}

type StoredFlipEvent = {
  id: string
  actor_id: string
  authorised_role: string
  authorised_role_name_ar: string | null
  effective_from: string
  scope_kind: string
  scope_ref: string
  new_pattern_id: string
  transition_day_rule_applied: string
  reason: string
  cutover_moment: string | null
  preview_report: FlipPreviewReport
  affected_contract_ids: string[]
}

async function storedFlipEvents(): Promise<StoredFlipEvent[]> {
  const { rows } = await ownerPool().query<StoredFlipEvent>(
    `SELECT f.id, f.actor_id, f.authorised_role, r.name_ar AS authorised_role_name_ar,
            f.effective_from::text AS effective_from, f.scope_kind,
            scope_ref, new_pattern_id, transition_day_rule_applied, reason,
            to_char(cutover_moment, 'HH24:MI') AS cutover_moment,
            preview_report, affected_contract_ids
       FROM flip_event f
       LEFT JOIN role r ON r.code = f.authorised_role
      ORDER BY f.decided_at`,
  )
  return rows
}

/**
 * THE COUNTERFACTUAL, computed from the rows rather than by deleting one.
 *
 * The walk `spec.md` §2.4 forbids: cover each date with its assignment segment, read that
 * segment's `pattern_day`, and never look at `transition_day_override` at all. After the
 * confirm it must come to 583,200 s — 43,200 less than the endpoint's answer — which is
 * what makes «the endpoint returned 626,400» a fact about the override being read FIRST
 * and not a coincidence of the fixture.
 */
async function segmentOnlySeconds(contractId: string): Promise<number> {
  const { rows } = await ownerPool().query<{ total: string }>(
    `SELECT COALESCE(SUM(pd.seconds), 0)::text AS total
       FROM pattern_assignment pa
       JOIN pattern_day pd
         ON pd.roster_pattern_id = pa.roster_pattern_id
        AND pd.date >= pa.valid_from
        AND (pa.valid_to IS NULL OR pd.date < pa.valid_to)
      WHERE pa.employment_contract_id = $1
        AND pd.day_kind = 'work'
        AND pd.date >= $2::date
        AND pd.date < $3::date`,
    [contractId, PERIOD_START, PERIOD_END],
  )
  return Number(rows[0]?.total ?? '0')
}

type AuditRow = {
  actor_id: string | null
  entity_type: string
  entity_id: string | null
  action: string
  reason: string | null
}

async function auditRowsFor(entityId: string): Promise<AuditRow[]> {
  const { rows } = await ownerPool().query<AuditRow>(
    `SELECT actor_id, entity_type, entity_id, action, reason
       FROM audit_event
      WHERE entity_id = $1
      ORDER BY at`,
    [entityId],
  )
  return rows
}

// --------------------------------------------------------------------- specs

let app!: TestApp
let world!: World

beforeAll(async () => {
  // Only `Date`. Timers stay real, so pg's connection timeouts, supertest and Nest are
  // untouched — the one thing being moved is the day the flip is judged against.
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(EDIT_DAY_INSTANT))
  app = await createTestApp()
})

afterAll(async () => {
  await app?.close()
  vi.useRealTimers()
})

beforeEach(async () => {
  // Per TEST, never per file: `test/setup.ts` truncates in its own `beforeEach`, so a
  // world seeded once would be gone before the first `it` runs.
  vi.setSystemTime(new Date(EDIT_DAY_INSTANT))
  world = await buildWorld(app)
})

describe('G4 · the golden numbers are the committed corpus, not this file', () => {
  // The floor under every other assertion here. Each constant above is re-derived from
  // `phosphateSecondsOn`, so a mistyped golden number fails HERE — naming itself — rather
  // than surfacing as an arithmetic failure inside the flip and being "fixed" there.
  it('re-derives every figure from phosphate-roster-2026.json', () => {
    const june = datesOf(PERIOD)
    expect(june, 'June 2026 has thirty days').toHaveLength(30)

    const before = june.filter((date) => date < FLIP_ON)
    const after = june.filter((date) => date > FLIP_ON)
    expect(before, '1–13 June').toHaveLength(13)
    expect(after, '15–30 June').toHaveLength(16)

    expect(
      new Date(`${FLIP_ON}T00:00:00Z`).getUTCDay(),
      '2026-06-14 is a Sunday — every Phosphate block boundary is (PHOSPHATE_BOUNDARY_DAY)',
    ).toBe(0)

    expect(
      phosphateSecondsOn('A1', FLIP_ON),
      'A1 works the morning half of its own block boundary that day',
    ).toBe(OUTGOING_SECONDS)
    expect(
      phosphateSecondsOn('A2', FLIP_ON),
      'A2 rests it — no six-hour day all year, and the 14th falls between its blocks. ' +
        'This is why a segment-only walk loses the whole transition day, not merely half',
    ).toBe(0)

    expect(fixtureSeconds('A1', before), "A1's 1–13 June is 78 h").toBe(A1_BEFORE_THE_14TH)
    expect(fixtureSeconds('A2', after), "A2's 15–30 June is 84 h").toBe(A2_AFTER_THE_14TH)
    expect(fixtureSeconds('A1', june), 'A1 alone would have given June 168 h').toBe(A1_JUNE)
    expect(fixtureSeconds('A2', june), 'A2 alone would have given June 168 h too').toBe(A2_JUNE)

    expect(
      A1_BEFORE_THE_14TH + TRANSITION_DAY_SECONDS + A2_AFTER_THE_14TH,
      '78 + 12 + 84 = 174 h — larger than either pattern alone, because one shift was ' +
        'worked on a day both rosters claim',
    ).toBe(JUNE_AFTER_THE_FLIP)
    expect(
      A1_BEFORE_THE_14TH + (phosphateSecondsOn('A2', FLIP_ON) ?? 0) + A2_AFTER_THE_14TH,
      '78 + 0 + 84 = 162 h — the defect this whole table exists to prevent',
    ).toBe(JUNE_WITHOUT_THE_OVERRIDE)
    expect(
      OUTGOING_SECONDS + INCOMING_SECONDS,
      'PD-69: one nominal morning day, 06:00–18:00, split at its own 12:00 handover',
    ).toBe(TRANSITION_DAY_SECONDS)
  })

  it('seeds A1 and A2 into pattern_day exactly as the fixture holds them', async () => {
    // Authored from the corpus, not generated (fixtures/p2 header). If this fails, every
    // assertion below is about a world that is not Phosphate's.
    const { rows } = await ownerPool().query<{ date: string; seconds: number; shift: string | null }>(
      `SELECT date::text AS date, seconds, shift_type_id AS shift
         FROM pattern_day WHERE roster_pattern_id = $1 ORDER BY date`,
      [world.a1.id],
    )
    expect(rows, 'thirty pattern days for June').toHaveLength(30)
    for (const row of rows) {
      expect(row.seconds, `A1 on ${row.date}`).toBe(phosphateSecondsOn('A1', row.date))
      expect(
        row.shift,
        `a worked day must carry the morning shift — PD-69 splits the OUTGOING shift's ` +
          `window, and a day with no shift type has no handover to split at (${row.date})`,
      ).toBe(row.seconds === 0 ? null : world.shifts.morningId)
    }

    const { rows: a2Rows } = await ownerPool().query<{ seconds: number; shift: string | null }>(
      'SELECT seconds, shift_type_id AS shift FROM pattern_day WHERE roster_pattern_id = $1 AND date = $2',
      [world.a2.id, FLIP_ON],
    )
    expect(a2Rows[0]?.seconds, 'A2 rests the 14th').toBe(0)
    expect(a2Rows[0]?.shift, 'and a rest day carries no shift').toBeNull()
  })
})

describe('G4 · the preview — what R-6 shows before confirm is possible', () => {
  it('returns the cut-over moment and one transition day of 6 h + 6 h = 12 h', async () => {
    const response = await postPreview(world)
    expect(response.status, response.text).toBeLessThan(300)
    const preview = response.body as FlipPreviewReport

    expect(
      preview.effective_from,
      'the date half of «cut-over 2026-06-14 12:00»',
    ).toBe(FLIP_ON)
    expect(
      preview.cutover_moment,
      'س6 — «وين بوقفه ووين بخليه؟». PD-69: the OUTGOING shift hands over at 12:00. Read ' +
        "as the INCOMING shift's handover (18:00, on the evening window's edge) the whole " +
        'shift transfers, the split disappears and none of the three gate numbers come out',
    ).toBe(CUTOVER)
    expect(preview.transition_day_rule_applied).toBe('split_at_handover')

    expect(
      preview.transition_days,
      'one contract in scope, one transition day — an empty list would satisfy every ' +
        '«every entry is…» assertion below and prove nothing',
    ).toHaveLength(1)
    const day = preview.transition_days[0]!
    expect(day.employment_contract_id).toBe(world.contractId)
    expect(day.person_id).toBe(world.personId)
    expect(day.date).toBe(FLIP_ON)
    expect(day.rule_applied).toBe('split_at_handover')
    expect(
      day.outgoing_seconds,
      'the six hours he works from 06:00 to the handover — the half gate.md names',
    ).toBe(OUTGOING_SECONDS)
    expect(
      day.incoming_seconds,
      'and the six from the handover to 18:00, which A2 rests and would otherwise vanish too',
    ).toBe(INCOMING_SECONDS)
    expect(
      day.seconds,
      'the two halves sum to the day, and migration 0200 CHECKs that they do',
    ).toBe(TRANSITION_DAY_SECONDS)
    expect(day.day_kind, 'twelve hours worked is a work day, not a rest one').toBe('work')
    expect(
      day.over_16h,
      'twelve hours raises no FR-ATT-9 alert; only double_shift does, and it does not block',
    ).toBe(false)
    expect(day.outgoing_pattern_id, 'the roster he is leaving').toBe(world.a1.id)
    expect(day.incoming_pattern_id, 'and the one he is joining').toBe(world.a2.id)

    expect(
      preview.affected_contract_ids,
      'one man, one contract — the scope R-6 shows before the button is enabled',
    ).toEqual([world.contractId])
  })

  it('carries Δالمطلوب and Δroster_hours for June and writes absolutely nothing', async () => {
    const before = await countsFor(world.contractId)
    expect(before, 'one open-ended A1 segment, no flip and no override yet').toEqual({
      segments: 1,
      overrides: 0,
      events: 0,
    })

    const response = await postPreview(world)
    expect(response.status, response.text).toBeLessThan(300)
    const preview = response.body as FlipPreviewReport

    const june = preview.hours_deltas.filter(
      (delta) => delta.period === PERIOD && delta.employment_contract_id === world.contractId,
    )
    expect(
      june,
      'exactly one row for (this contract, 2026-06) — R-6 shows before and after per month',
    ).toHaveLength(1)
    const delta = june[0]!

    expect(
      delta.required_seconds_before,
      "A1 open-ended over the whole month: the fixture's 168 h",
    ).toBe(A1_JUNE)
    expect(
      delta.required_seconds_after,
      '78 h on A1 + the 12 h transition day + 84 h on A2 = 174 h. The flip ADDS six hours ' +
        'to June rather than moving them, because the transition day is a real shift',
    ).toBe(JUNE_AFTER_THE_FLIP)

    // June holds no public holiday in this world, so the two quantities coincide here.
    // That they are DIFFERENT quantities is proved where a PH day exists —
    // `inv-22.spec.ts` and `projection-ph-difference.spec.ts`. What is asserted here is
    // that the preview reports BOTH: a flip that shows only المطلوب leaves BR-6a's
    // denominator (§5.5.2) to be discovered after the fact.
    expect(
      delta.roster_seconds_before,
      'roster_hours before — equal to المطلوب only because June carries no PH day',
    ).toBe(A1_JUNE)
    expect(delta.roster_seconds_after, 'and after').toBe(JUNE_AFTER_THE_FLIP)

    expect(
      await countsFor(world.contractId),
      'a preview is a computation, not a write — «nothing is written» is the reason the ' +
        'preview can be shown to the people who have to live with the flip',
    ).toEqual(before)

    expect(preview.inputs_hash.length, 'confirm compares against this').toBeGreaterThan(0)
    expect(preview.preview_id.length, 'and confirm posts this').toBeGreaterThan(0)
  })

  it('labels the pay delta indicative, and never returns a bare number', async () => {
    const response = await postPreview(world)
    expect(response.status, response.text).toBeLessThan(300)
    const preview = response.body as FlipPreviewReport

    expect(
      preview.pay_impact.length,
      'PRD §5.2.2 asks for the pay impact beside the hours; an empty array would make ' +
        'every assertion below vacuous and would tell R-6 nothing to render',
    ).toBeGreaterThan(0)
    expect(
      preview.pay_impact.some(
        (entry) => entry.employment_contract_id === world.contractId && entry.period === PERIOD,
      ),
      'the man whose roster is turning over, in the month it turns',
    ).toBe(true)

    for (const entry of preview.pay_impact) {
      // A delta of zero and «not computed» are structurally different answers, and
      // conflating them is how a screen tells somebody a flip is free. Phase 2 has one
      // pay-model template; where none resolves, the honest answer is `not_computed`
      // with a reason — never `0`.
      expect(
        ['indicative', 'not_computed'],
        `${entry.period}: the pay half is exact only from phase 5 (spec §8)`,
      ).toContain(entry.status)

      if (entry.status === 'indicative') {
        expect(typeof entry.delta, 'money crosses the wire as a decimal STRING (INV-5)').toBe(
          'string',
        )
        expect(typeof entry.amount_before).toBe('string')
        expect(typeof entry.amount_after).toBe('string')
      } else {
        expect(entry.delta, 'not computed is not zero').toBeNull()
        expect(entry.amount_before).toBeNull()
        expect(entry.amount_after).toBeNull()
        expect(
          (entry.reason ?? '').trim().length,
          'and it says WHY it could not be computed — R-6 renders that sentence',
        ).toBeGreaterThan(0)
      }
    }
  })

  it('returns an empty touched-sheet list from the approval-instance source when no sheets exist', async () => {
    const response = await postPreview(world)
    expect(response.status, response.text).toBeLessThan(300)
    const preview = response.body as FlipPreviewReport

    expect(
      preview.reopen_days,
      'this fixture has no attendance sheets with current approval instances',
    ).toEqual([])
    expect(
      preview.reopen_source,
      'the preview identifies that its touched-sheet rows come from current approval instances',
    ).toBe('ApprovalStations')

    // The RECORD of the call gate.md describes — «the ApprovalReopenSource double was
    // called with the contract and the range from the 14th». Observing the call itself
    // needs the double injected into the service, which needs the module P2-T10 creates;
    // what is observable at the API boundary is that the report names the contract and
    // the range the source was asked about, and it must.
    expect(preview.affected_contract_ids).toEqual([world.contractId])
    expect(preview.effective_from, 'the range the source was asked about starts here').toBe(
      FLIP_ON,
    )
  })
})

describe('G4 · the confirm — two segments, one override, one event', () => {
  it('closes A1 at the 14th exclusive, opens A2 from it, and writes the transition day', async () => {
    const { preview, event } = await flipThrough(world)

    const segments = await segmentsOf(world.contractId)
    expect(segments, 'a flip closes and opens; it never deletes').toHaveLength(2)

    const [outgoing, incoming] = segments as [SegmentRow, SegmentRow]
    expect(outgoing.id, 'the SAME row, closed — not a replacement').toBe(world.a1SegmentId)
    expect(outgoing.roster_pattern_id).toBe(world.a1.id)
    expect(outgoing.valid_from).toBe(PLAN_FROM)
    expect(
      outgoing.valid_to,
      'EXCLUSIVE: `[valid_from, valid_to)`, so the 13th is A1\'s last covered day. Closing ' +
        'at the 13th instead would give the 14th to A1 as well and the EXCLUDE would refuse ' +
        'the new segment outright',
    ).toBe(FLIP_ON)

    expect(incoming.roster_pattern_id).toBe(world.a2.id)
    expect(incoming.valid_from, 'A2 takes over on the 14th').toBe(FLIP_ON)
    expect(
      incoming.valid_to,
      'open-ended: «يضل ماشي عليه لحد ما أجي أغيّره» (third meeting §3.1)',
    ).toBeNull()
    expect(incoming.flip_event_id, 'the segment points back at the decision that opened it').toBe(
      event.id,
    )
    expect(
      incoming.department_id,
      "the segment's department is the contract's — migration 0200's trigger refuses any other",
    ).toBe(world.departmentId)

    const overrides = await overridesOf(world.contractId)
    expect(
      overrides,
      'EXACTLY ONE override row. Two would double-count the day; none loses it entirely',
    ).toHaveLength(1)
    const override = overrides[0]!
    expect(override.date).toBe(FLIP_ON)
    expect(
      override.outgoing_seconds,
      'gate.md\'s «outgoing_seconds = 21600» — the morning he actually worked',
    ).toBe(OUTGOING_SECONDS)
    expect(override.incoming_seconds).toBe(INCOMING_SECONDS)
    expect(override.seconds).toBe(TRANSITION_DAY_SECONDS)
    expect(override.day_kind).toBe('work')
    expect(override.rule_applied).toBe('split_at_handover')
    expect(override.outgoing_pattern_id).toBe(world.a1.id)
    expect(override.incoming_pattern_id).toBe(world.a2.id)
    expect(override.flip_event_id).toBe(event.id)

    const stored = await storedFlipEvents()
    expect(stored, 'one flip, one event').toHaveLength(1)
    const row = stored[0]!
    expect(row.scope_kind).toBe('contract')
    expect(row.scope_ref).toBe(world.contractId)
    expect(row.effective_from).toBe(FLIP_ON)
    expect(row.new_pattern_id).toBe(world.a2.id)
    expect(row.transition_day_rule_applied).toBe('split_at_handover')
    expect(row.cutover_moment, 'the moment, stored so it can be shown again').toBe(CUTOVER)
    expect(
      row.affected_contract_ids,
      'PD-63: TEXT[] of application ULIDs, holding the one contract this flip touched',
    ).toEqual([world.contractId])
    expect(row.actor_id, 'who decided').toBe(world.actorId)
    expect(
      (row.authorised_role ?? '').length,
      'and under which authority. Which role string is recorded is a judgement call; ' +
        'recording none is not — spec §2.3 makes the flip authority CONFIGURED',
    ).toBeGreaterThan(0)
    expect(row.authorised_role_name_ar).toBe('project_manager')

    // «records the flip_event with preview_report». Stored rather than recomputed,
    // because in six months, when somebody asks why that month was short, the answer has
    // to be the picture that was on the screen and not a recomputation of a world that
    // has moved (flip_event's own table comment).
    expect(row.preview_report, 'the report the actor saw, kept').toBeTruthy()
    expect(row.preview_report.preview_id).toBe(preview.preview_id)
    expect(row.preview_report.cutover_moment).toBe(CUTOVER)
    expect(row.preview_report.transition_days).toHaveLength(1)
    expect(row.preview_report.transition_days[0]?.outgoing_seconds).toBe(OUTGOING_SECONDS)
    expect(row.preview_report.reopen_source).toBe('ApprovalStations')
  })
})

describe('G4 · proposed-month confirm governance', () => {
  it('refuses the confirm without writes and applies that same preview after withdrawClose', async () => {
    const previewed = await postPreview(world)
    expect(previewed.status, previewed.text).toBeLessThan(300)
    const previewId = (previewed.body as FlipPreviewReport).preview_id
    if (world.departmentId === null) throw new Error('precondition: flip contract has a department')
    const period = await seedAccountingPeriodFixture({
      departmentId: world.departmentId,
      yearMonth: PERIOD,
      status: 'proposed',
    })
    const before = await countsFor(world.contractId)

    const refused = await postConfirm(world, previewId, { key: '01JAG4FL0PPROPOSEDFAIL0001' })
    expect(refused.status, refused.text).toBe(409)
    expect((refused.body as ErrorEnvelope).code).toBe('PeriodProposed')
    expect(await countsFor(world.contractId)).toEqual(before)

    const { agent: closeAgent } = await app.asStaff()
    const withdrawn = await closeAgent
      .post(`/api/payroll/periods/${period.id}/withdraw-close`)
      .set('Idempotency-Key', 'g4-proposed-withdraw')
      .send({ note: 'سحب الاقتراح قبل قلب الروستر' })
    expect(withdrawn.status, withdrawn.text).toBe(200)

    const retried = await postConfirm(world, previewId, { key: '01JAG4FL0PPROPOSEDSUCCESS01' })
    expect(retried.status, retried.text).toBeLessThan(300)
    expect(await countsFor(world.contractId)).toMatchObject({ segments: before.segments + 1, overrides: 1, events: 1 })
  })
})

describe('G4 · THE HEADLINE — the transition day\'s outgoing hours appear in المطلوب', () => {
  it('returns 626,400 s for June, where the segment-only walk gives 583,200', async () => {
    await flipThrough(world)

    const response = await world.agent.get(
      `/api/required-hours?contract=${world.contractId}&period=${PERIOD}`,
    )
    expect(response.status, response.text).toBeLessThan(300)
    const body = requiredRowOf(response)

    expect(
      body.required.seconds,
      'June المطلوب after the flip: 78 h on A1 + the 12 h transition day + 84 h on A2 = 174 h',
    ).toBe(JUNE_AFTER_THE_FLIP)
    expect(body.employment_contract_id).toBe(world.contractId)
    expect(body.period).toBe(PERIOD)
    expect(body.face).toBe('payroll')

    // The counterfactual, from the rows the walk would have read had it never looked at
    // `transition_day_override`. WITHOUT THE OVERRIDE THE MAN LOSES THE SIX HOURS HE
    // ACTUALLY WORKED ON THE MORNING OF THE 14TH — and the other six with them, because
    // the segment covering the 14th is the NEW one and A2 rests that day. That silent
    // loss at every flip is the defect this table, and this gate row, exist to prevent.
    const naive = await segmentOnlySeconds(world.contractId)
    expect(
      naive,
      '78 + 0 + 84 = 162 h. A walk that reads only the covering segment produces this, ' +
        'looks perfectly plausible, and is short by a whole shift',
    ).toBe(JUNE_WITHOUT_THE_OVERRIDE)
    expect(
      body.required.seconds - naive,
      'the full difference is 43,200 s — BOTH halves of the transition day (PD-71)',
    ).toBe(TRANSITION_DAY_SECONDS)
    expect(
      body.required.seconds - naive - INCOMING_SECONDS,
      'of which gate.md\'s «+21,600» is the OUTGOING half, the one the PRD gate names',
    ).toBe(OUTGOING_SECONDS)

    // And it is present as a TRACEABLE fact, not merely as a larger total: R-7 renders
    // this row through <WhyThisNumber>, and `source` is what tells the reader the day did
    // not come from either roster.
    const entry = body.breakdown.find((row) => row.date === FLIP_ON)
    expect(entry, 'the 14th must appear in the breakdown at all').toBeDefined()
    expect(
      entry?.source,
      'read FIRST from the override, never from the covering segment (spec §2.4)',
    ).toBe('override')
    expect(
      entry?.required_seconds,
      'the whole transition day, of which 21,600 s is the outgoing half the override carries',
    ).toBe(TRANSITION_DAY_SECONDS)
    expect(entry?.day_kind).toBe('work')

    const override = (await overridesOf(world.contractId))[0]
    expect(
      override?.outgoing_seconds,
      'and the outgoing half is nameable on the row itself — R-11 shows the 6 + 6',
    ).toBe(OUTGOING_SECONDS)
    expect((override?.outgoing_seconds ?? 0) + (override?.incoming_seconds ?? 0)).toBe(
      entry?.required_seconds,
    )

    expect(body.employed_days, 'he was employed every day of June').toBe(30)
    expect(
      body.breakdown,
      'one entry per employed date — the trace, bounded at 31 (spec §7)',
    ).toHaveLength(30)
  })

  it('returns the row R-11 renders, with both halves and the flip id', async () => {
    const { event } = await flipThrough(world)

    const response = await world.agent.get(
      `/api/transition-days?contract=${world.contractId}&period=${PERIOD}`,
    )
    expect(response.status, response.text).toBeLessThan(300)
    const body = response.body as { rows: TransitionDayRow[]; total_row_count: number }

    expect(body.rows, 'one transition day in June for this contract').toHaveLength(1)
    expect(body.total_row_count, 'INV-9: a list states its row count').toBe(1)

    const row = body.rows[0]!
    expect(row.employment_contract_id).toBe(world.contractId)
    expect(row.person_id).toBe(world.personId)
    expect(row.date).toBe(FLIP_ON)
    expect(
      row.outgoing_seconds,
      'R-11 shows the two halves, not the total — «six because he is leaving» and «six ' +
        'because he is arriving» are different facts about the same number',
    ).toBe(OUTGOING_SECONDS)
    expect(row.incoming_seconds).toBe(INCOMING_SECONDS)
    expect(row.seconds).toBe(TRANSITION_DAY_SECONDS)
    expect(row.rule_applied).toBe('split_at_handover')
    expect(row.day_kind).toBe('work')
    expect(row.outgoing_pattern_id, 'A1 → A2, with the link back to the decision').toBe(world.a1.id)
    expect(row.incoming_pattern_id).toBe(world.a2.id)
    expect(row.outgoing_pattern_code).toBe('A1')
    expect(row.incoming_pattern_code).toBe('A2')
    expect(row.flip_event_id).toBe(event.id)
    expect(row.cutover_moment).toBe(CUTOVER)
  })
})

describe('G4 · the same confirm twice is one flip', () => {
  it('replays the stored response and leaves one event, one override and two segments', async () => {
    const previewed = await postPreview(world)
    expect(previewed.status, previewed.text).toBeLessThan(300)
    const previewId = (previewed.body as FlipPreviewReport).preview_id

    const first = await postConfirm(world, previewId)
    expect(first.status, first.text).toBeLessThan(300)

    const replay = await postConfirm(world, previewId)

    // The same response, not merely another successful one. A tablet whose first attempt
    // timed out never saw the flip it made; the replay is its only chance to learn what it
    // did. And a flip applied twice would close the new segment against itself, write a
    // second transition day for the same date, and double the six hours on the 14th.
    expect(replay.status, replay.text).toBe(first.status)
    expect(replay.body, 'one key, one answer').toEqual(first.body)

    expect(await countsFor(world.contractId), 'one key, one flip').toEqual({
      segments: 2,
      overrides: 1,
      events: 1,
    })

    const response = await world.agent.get(
      `/api/required-hours?contract=${world.contractId}&period=${PERIOD}`,
    )
    expect(response.status, response.text).toBeLessThan(300)
    expect(
      requiredRowOf(response).required.seconds,
      'and المطلوب is still 174 h — a replayed flip that added the transition day twice ' +
        'would read 180 and nobody would know which month was wrong',
    ).toBe(JUNE_AFTER_THE_FLIP)
  })
})

describe('G4 · audited, and an unexplained flip is refused', () => {
  it('writes an audit row naming the flip and carrying the reason', async () => {
    const { event } = await flipThrough(world)

    const rows = await auditRowsFor(event.id)
    expect(
      rows,
      'spec §7: every mutation here is audited and the flip is `is_sensitive`. A flip ' +
        'cannot be undone by editing anything — the correction is another flip — so a ' +
        'change of that shape with no record is one nobody can explain afterwards',
    ).toHaveLength(1)

    const row = rows[0]!
    expect(row.entity_id).toBe(event.id)
    expect(row.entity_type, 'the event is the entity the flip created').toBe('flip_event')
    expect(row.actor_id, 'the man who decided, not the service').toBe(world.actorId)
    expect(row.reason, 'the reason he gave, kept verbatim').toBe(FLIP_REASON)
    // `audit_event.action` is a CLOSED vocabulary (migration 0107) and 0200 adds no verb
    // to it, so a flip records itself under one of the existing two that fit. Which one is
    // a judgement call; recording NEITHER is not.
    expect(['create', 'apply'], 'a flip is a creation of a decision').toContain(row.action)
  })

  it('refuses a confirm whose reason is only whitespace, and applies nothing', async () => {
    const previewed = await postPreview(world)
    expect(previewed.status, previewed.text).toBeLessThan(300)
    const previewId = (previewed.body as FlipPreviewReport).preview_id

    // Three spaces, not the empty string: `reasonText` is `min(3)`, so a space-filled
    // reason passes the SCHEMA and must be refused by the sensitive-action rule instead.
    // «mandatory» has to mean more than a non-empty string or it becomes «تعديل».
    const refusal = await postConfirm(world, previewId, {
      reason: '   ',
      key: '01JAG4FL0PBLANKREASON00001',
    })

    expect(refusal.status, refusal.text).toBe(422)
    expect(
      (refusal.body as ErrorEnvelope).code,
      'the client renders `code`, and the operator\'s remedy — type a reason — is ' +
        'specific to this refusal, not to a generic validation failure',
    ).toBe(DOMAIN_ERROR_CODES.ReasonRequired)

    expect(
      await countsFor(world.contractId),
      'a refused flip is not a flip: the A1 segment is still open-ended, no transition day ' +
        'exists, and June is still 168 h',
    ).toEqual({ segments: 1, overrides: 0, events: 0 })
    expect(
      await segmentOnlySeconds(world.contractId),
      'A1 alone, untouched, over the whole month',
    ).toBe(A1_JUNE)
  })
})
