import {
  DOMAIN_ERROR_CODES,
  type CoverageExceptionPreview,
  type CoverageExceptionRow,
  type RunClassificationQuery,
} from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { runPairingMachine } from '../../src/operations/attendance/cleaning/state-machine.js'
import { rosterShiftWindowsFor, type RosterShiftWindow } from '../../src/operations/attendance/cleaning/roster-window.js'
import type { StreamPunch } from '../../src/operations/attendance/cleaning/streams.js'
import { createClassificationRunner } from '../../src/operations/classification/index.js'
import { createShiftsPricer } from '../../src/money/payroll/templates/pay-model/shifts.js'
import type { PayModelEvaluationInput } from '../../src/money/payroll/index.js'
import { rosterDays } from '../../src/operations/rostering/index.js'
import type { WriteContext } from '../../src/platform/db/repository.js'
import {
  seedContractFixture,
  seedLookupsFixture,
  seedOrgFixture,
  seedPersonFixture,
} from '../fixtures/p1/index.js'
import {
  seedAssignmentFixture,
  seedFlipEventFixture,
  seedHolidayFixture,
  seedPatternFixture,
  seedShiftTypesFixture,
  seedTransitionDayOverrideFixture,
  type DaySpec,
} from '../fixtures/p2/index.js'
import { seedAttendanceRecordFixture, seedAttendanceRuleLayer } from '../fixtures/p3/index.js'
import { completeDepartmentDaysFixture } from '../fixtures/approval/complete-sheets.js'
import { seedAccountingPeriodFixture } from '../fixtures/p5/index.js'
import { seedReasonCode } from '../fixtures/p0/index.js'
import { ownerPool } from '../setup.js'
import { createTestApp, type TestApp } from '../support/app.js'

/**
 * 0745 — the temporary roster coverage exception («استثناء تغطية مؤقت»).
 *
 * The client's case: a 12-hour worker covers his absent colleague's shift as well as his
 * own (≈ 24 h), then rests on a shift he was rostered to work, then returns to his rotation.
 * A REDISTRIBUTION of the roster's own hours — `12 + 12 → 24 + 0` — never overtime, never
 * absence, never a pattern change.
 *
 * THE WORLD. One worker (A) on a 12-hour, four-day rotation — work, work, rest, rest —
 * from 1 May 2026 through June, on the 06:00–18:00 morning shift. The clock is pinned to
 * 5 June, so May is the past (attendance exists, a correction is past-dated) and June the
 * future. A colleague (B) is the absent one.
 *
 *   May:  1 W · 2 W · 3 R · 4 R · 5 W · 6 W · 7 R · 8 R · 9 W · 10 W · 11 R · 12 R · 13 W …
 *   16 work days × 12 h = 192 h of المطلوب.
 */

const HOUR = 3600
const PERIOD = '2026-05'
const NOW = '2026-06-05T06:00:00Z' // 09:00 Asia/Amman
const COVER = '2026-05-09'
const REST = '2026-05-10'
const LATER_WORK_DAY = '2026-05-13'

const CTX: WriteContext = {
  actorId: 'coverage-exception-spec',
  actorRole: 'system',
  realm: 'staff',
  requestId: 'coverage-exception-spec',
}

function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
}

function isWorkDay(date: string): boolean {
  const index = Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse('2026-05-01T00:00:00Z')) / 86_400_000)
  return index % 4 === 0 || index % 4 === 1
}

function rotationDays(shiftTypeId: string): DaySpec[] {
  const days: DaySpec[] = []
  for (let date = '2026-05-01'; date <= '2026-06-30'; date = addDays(date, 1)) {
    days.push(
      isWorkDay(date)
        ? { date, day_kind: 'work', seconds: 12 * HOUR, shift_type_id: shiftTypeId }
        : { date, day_kind: 'rest', seconds: 0, shift_type_id: null },
    )
  }
  return days
}

type World = {
  requester: { agent: Agent; userAccountId: string }
  approver: { agent: Agent; userAccountId: string }
  departmentId: string
  siteId: string
  contractA: string
  personA: string
  contractB: string
  patternId: string
  otherPatternId: string
  assignmentId: string
  morningShiftId: string
}

async function seedWorld(): Promise<World> {
  const requester = await app.asStaff()
  const approver = await app.asStaff()
  const org = await seedOrgFixture()
  const lookups = await seedLookupsFixture({ commercialContractId: org.commercialContractId })
  const personA = await seedPersonFixture({ n: 1 })
  const personB = await seedPersonFixture({ n: 2 })
  const contractA = await seedContractFixture({
    n: 1,
    personId: personA.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    jobTitleId: lookups.jobTitleIds[0],
    gradeId: lookups.gradeIds[0],
  })
  const contractB = await seedContractFixture({
    n: 2,
    personId: personB.id,
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    jobTitleId: lookups.jobTitleIds[1],
    gradeId: lookups.gradeIds[1],
  })
  const shifts = await seedShiftTypesFixture()
  const pattern = await seedPatternFixture({
    n: 71,
    id: 'PTRN-COVX-ROT',
    code: 'COVX-ROT',
    nameAr: 'دوار ١٢ ساعة (يومان عمل، يومان راحة)',
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    periodKind: 'date_range',
    days: rotationDays(shifts.morningId),
  })
  const other = await seedPatternFixture({
    n: 72,
    id: 'PTRN-COVX-OTHER',
    code: 'COVX-OTHER',
    nameAr: 'نمط آخر',
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    periodKind: 'date_range',
    days: rotationDays(shifts.morningId),
  })
  const assignment = await seedAssignmentFixture({
    n: 71,
    employmentContractId: contractA.id,
    rosterPatternId: pattern.id,
    validFrom: '2026-05-01',
    validTo: null,
    reason: 'دوار الاختبار',
  })
  await seedAssignmentFixture({
    n: 72,
    employmentContractId: contractB.id,
    rosterPatternId: pattern.id,
    validFrom: '2026-05-01',
    validTo: null,
    reason: 'الزميل الغائب',
  })
  return {
    requester,
    approver,
    departmentId: org.openDepartmentId,
    siteId: org.siteId,
    contractA: contractA.id,
    personA: personA.id,
    contractB: contractB.id,
    patternId: pattern.id,
    otherPatternId: other.id,
    assignmentId: assignment.id,
    morningShiftId: shifts.morningId,
  }
}

/** Attendance for May: 12 h on every work day, 24 h on the cover day, nothing on the rest day. */
async function seedMayAttendance(world: World): Promise<Map<string, string>> {
  await seedAttendanceRuleLayer()
  await ownerPool().query(
    `UPDATE rule_set SET effective_from = '2026-01-01' WHERE kind = 'system' AND status = 'active'`,
  )
  const records = new Map<string, string>()
  for (let date = '2026-05-01'; date <= '2026-05-31'; date = addDays(date, 1)) {
    if (!isWorkDay(date) || date === REST) continue
    const record = await seedAttendanceRecordFixture({
      employmentContractId: world.contractA,
      departmentId: world.departmentId,
      entryDate: date,
      payableSeconds: (date === COVER ? 24 : 12) * HOUR,
    })
    records.set(date, record.id)
  }
  return records
}

async function classifyMay(world: World): Promise<void> {
  const query: RunClassificationQuery = { scope: 'department', ref: world.departmentId, period: PERIOD }
  await createClassificationRunner().run(query, CTX)
}

type DayRow = { basic_seconds: number; overtime_seconds: number; roster_seconds: number | null; roster_day_kind: string }

async function dayRow(recordId: string): Promise<DayRow> {
  const { rows } = await ownerPool().query<DayRow>(
    `SELECT basic_seconds, overtime_seconds, roster_seconds, roster_day_kind
       FROM day_classification WHERE attendance_record_id = $1`,
    [recordId],
  )
  if (!rows[0]) throw new Error(`no day_classification for ${recordId}`)
  return rows[0]
}

/** Exactly what payroll reads: the day_classification rollup and المطلوب from the walk. */
async function payrollView(contractId: string): Promise<{ basic: number; overtime: number; required: number }> {
  const { rows } = await ownerPool().query<{ basic: string; overtime: string }>(
    `SELECT COALESCE(sum(basic_seconds), 0)::text AS basic, COALESCE(sum(overtime_seconds), 0)::text AS overtime
       FROM day_classification
      WHERE employment_contract_id = $1 AND entry_date BETWEEN '2026-05-01' AND '2026-05-31'`,
    [contractId],
  )
  const days = await rosterDays([contractId], '2026-05-01', '2026-05-31', 'payroll')
  return {
    basic: Number(rows[0]?.basic ?? 0),
    overtime: Number(rows[0]?.overtime ?? 0),
    required: days.reduce((sum, d) => sum + d.required_seconds, 0),
  }
}

function priceShifts(view: { basic: number; required: number }, salary = '600'): string {
  const lines = createShiftsPricer().price({
    employmentContractId: 'EC-X',
    payRate: salary,
    basicSeconds: view.basic,
    requiredSeconds: view.required,
    ruleId: null,
  } as unknown as PayModelEvaluationInput)
  return String((lines[0] as { exactAmount: string }).exactAmount)
}

async function roster(contractId: string, from: string, to: string) {
  const days = await rosterDays([contractId], from, to, 'payroll')
  return new Map(days.map((d) => [d.date, d]))
}

function coverDraft(world: World, overrides: Partial<{ coverSeconds: number; restSeconds: number; restKind: 'work' | 'rest' }> = {}) {
  return {
    employment_contract_id: world.contractA,
    absent_employment_contract_id: world.contractB,
    covered_shift_type_id: world.morningShiftId,
    covered_position: 'مشغل وحدة التعبئة',
    days: [
      { date: COVER, day_kind: 'work', seconds: overrides.coverSeconds ?? 24 * HOUR },
      {
        date: REST,
        day_kind: overrides.restKind ?? 'rest',
        seconds: overrides.restSeconds ?? 0,
      },
    ],
  }
}

async function request(world: World, body: Record<string, unknown>) {
  return world.requester.agent.post('/api/coverage-exceptions').send({ reason: 'تغطية زميل غائب', ...body })
}

async function approve(world: World, id: string) {
  return world.approver.agent.post(`/api/coverage-exceptions/${id}/approve`).send({ note: 'موافق' })
}

async function requestAndApprove(world: World, body: Record<string, unknown>): Promise<CoverageExceptionRow> {
  const created = await request(world, body)
  expect(created.status, created.text).toBe(201)
  const approved = await approve(world, (created.body as CoverageExceptionRow).id)
  expect(approved.status, approved.text).toBe(201)
  return approved.body as CoverageExceptionRow
}

let app: TestApp

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(NOW))
  app = await createTestApp()
})

afterAll(async () => {
  await app?.close()
  vi.useRealTimers()
})

beforeEach(() => {
  vi.setSystemTime(new Date(NOW))
})

afterEach(() => {
  vi.unstubAllEnvs()
})

// ------------------------------------------------------------------ the balanced case

describe('12 + 12 → 24 + 0: the balanced coverage exception', () => {
  it('previews the before/after, balanced to the second', async () => {
    const world = await seedWorld()
    const response = await world.requester.agent.post('/api/coverage-exceptions/preview').send(coverDraft(world))
    expect(response.status, response.text).toBe(201)
    const preview = response.body as CoverageExceptionPreview
    expect(preview.baseline_seconds).toBe(24 * HOUR)
    expect(preview.proposed_seconds).toBe(24 * HOUR)
    expect(preview.difference_seconds).toBe(0)
    expect(preview.balanced).toBe(true)
    expect(preview.can_submit, JSON.stringify(preview.issues)).toBe(true)
    expect(preview.days.map((d) => [d.date, d.baseline.seconds, d.proposed.seconds, d.proposed.day_kind])).toEqual([
      [COVER, 12 * HOUR, 24 * HOUR, 'work'],
      [REST, 12 * HOUR, 0, 'rest'],
    ])
    expect(preview.days[0]?.proposed.window, 'a 24-hour cover starting at the own shift: 06:00 → 06:00').toEqual({
      window_start: '06:00',
      window_end: '06:00',
      crosses_midnight: true,
    })
  })

  it('changes nothing until approved, then the effective roster reads 24 then rest — and the month is unchanged', async () => {
    const world = await seedWorld()
    const monthBefore = await roster(world.contractA, '2026-05-01', '2026-06-30')

    const created = await request(world, coverDraft(world))
    expect(created.status, created.text).toBe(201)
    const pending = created.body as CoverageExceptionRow
    expect(pending.status).toBe('pending')
    const stillBefore = await roster(world.contractA, COVER, REST)
    expect(stillBefore.get(COVER)?.required_seconds, 'a pending request is not the roster').toBe(12 * HOUR)

    const approvedResponse = await approve(world, pending.id)
    expect(approvedResponse.status, approvedResponse.text).toBe(201)
    expect((approvedResponse.body as CoverageExceptionRow).status).toBe('approved')

    const after = await roster(world.contractA, '2026-05-01', '2026-06-30')
    expect(after.get(COVER)).toMatchObject({ source: 'coverage_exception', day_kind: 'work', required_seconds: 24 * HOUR, roster_seconds: 24 * HOUR })
    expect(after.get(REST)).toMatchObject({ source: 'coverage_exception', day_kind: 'rest', required_seconds: 0 })
    expect(after.get(COVER)?.pattern_code, 'the underlying pattern is still named').toBe('COVX-ROT')

    const sum = (m: Map<string, { required_seconds: number; date: string }>, month: string) =>
      [...m.values()].filter((d) => d.date.startsWith(month)).reduce((s, d) => s + d.required_seconds, 0)
    expect(sum(after, '2026-05'), 'المطلوب for May is unchanged').toBe(sum(monthBefore, '2026-05'))
    expect(sum(after, '2026-05')).toBe(192 * HOUR)

    // Return to the rotation: every other day of May and June is byte-identical.
    for (const [date, day] of monthBefore) {
      if (date === COVER || date === REST) continue
      expect(after.get(date), `${date} reads the original rotation`).toEqual(day)
    }
  })

  it('never writes the assignment, the pattern, a transition day or a flip', async () => {
    const world = await seedWorld()
    const snapshot = async () => {
      const assignments = await ownerPool().query('SELECT * FROM pattern_assignment ORDER BY id')
      const patterns = await ownerPool().query('SELECT * FROM roster_pattern ORDER BY id')
      const days = await ownerPool().query('SELECT count(*)::int AS n, sum(seconds)::bigint AS s FROM pattern_day')
      const transitions = await ownerPool().query('SELECT count(*)::int AS n FROM transition_day_override')
      const flips = await ownerPool().query('SELECT count(*)::int AS n FROM flip_event')
      return JSON.stringify([assignments.rows, patterns.rows, days.rows, transitions.rows, flips.rows])
    }
    const before = await snapshot()
    await requestAndApprove(world, coverDraft(world))
    expect(await snapshot(), 'the cycle position, crew offset and segment are exactly as they were').toBe(before)
  })
})

// -------------------------------------------------------- the compensating rest date

describe('the compensating rest', () => {
  it('defaults to the next scheduled work day', async () => {
    const world = await seedWorld()
    const response = await world.requester.agent
      .post('/api/coverage-exceptions/propose')
      .send({ employment_contract_id: world.contractA, cover_date: COVER, absent_employment_contract_id: world.contractB })
    expect(response.status, response.text).toBe(201)
    const preview = response.body as CoverageExceptionPreview
    expect(preview.compensating_rest_date).toBe(REST)
    expect(preview.balanced).toBe(true)
    expect(preview.can_submit, JSON.stringify(preview.issues)).toBe(true)
    expect(preview.days.map((d) => [d.date, d.proposed.seconds])).toEqual([
      [COVER, 24 * HOUR],
      [REST, 0],
    ])
    expect(preview.absent_person_name_ar, 'the absent colleague is named for traceability').toBeTruthy()
  })

  it('may be moved to a later scheduled work day, and the window still balances', async () => {
    const world = await seedWorld()
    // Cover the 10th (W); rest on the 13th (the next work day after the 11th/12th rest days).
    const cover = REST
    const propose = await world.requester.agent.post('/api/coverage-exceptions/propose').send({
      employment_contract_id: world.contractA,
      cover_date: cover,
      compensating_rest_date: LATER_WORK_DAY,
    })
    expect(propose.status, propose.text).toBe(201)
    const preview = propose.body as CoverageExceptionPreview
    expect(preview.from_date).toBe(cover)
    expect(preview.to_date).toBe(LATER_WORK_DAY)
    expect(preview.days.map((d) => [d.date, d.baseline.seconds, d.proposed.seconds])).toEqual([
      [cover, 12 * HOUR, 24 * HOUR],
      ['2026-05-11', 0, 0],
      ['2026-05-12', 0, 0],
      [LATER_WORK_DAY, 12 * HOUR, 0],
    ])
    expect(preview.baseline_seconds).toBe(preview.proposed_seconds)
    expect(preview.can_submit, JSON.stringify(preview.issues)).toBe(true)

    const row = await requestAndApprove(world, {
      employment_contract_id: world.contractA,
      days: preview.days.map((d) => ({ date: d.date, day_kind: d.proposed.day_kind, seconds: d.proposed.seconds })),
    })
    const after = await roster(world.contractA, cover, '2026-05-14')
    expect(after.get(cover)?.required_seconds).toBe(24 * HOUR)
    expect(after.get('2026-05-11')?.source, 'an unchanged day keeps reading the rotation').toBe('segment')
    expect(after.get(LATER_WORK_DAY)).toMatchObject({ source: 'coverage_exception', day_kind: 'rest', required_seconds: 0 })
    expect(after.get('2026-05-14')).toMatchObject({ source: 'segment', required_seconds: 12 * HOUR })
    expect(row.days).toHaveLength(4)
  })
})

// ------------------------------------------------------------------ the refusals

describe('an unbalanced request is not a coverage exception', () => {
  it('previews the difference and refuses 12 + 12 → 24 + 12 with 422, writing nothing', async () => {
    const world = await seedWorld()
    const draft = coverDraft(world, { restKind: 'work', restSeconds: 12 * HOUR })
    const preview = await world.requester.agent.post('/api/coverage-exceptions/preview').send(draft)
    expect(preview.status, preview.text).toBe(201)
    const body = preview.body as CoverageExceptionPreview
    expect(body.balanced).toBe(false)
    expect(body.difference_seconds).toBe(12 * HOUR)
    expect(body.can_submit).toBe(false)
    expect(body.issues.map((i) => i.code)).toContain('unbalanced')

    const created = await request(world, draft)
    expect(created.status, created.text).toBe(422)
    expect(created.body.code).toBe(DOMAIN_ERROR_CODES.CoverageExceptionUnbalanced)
    expect(created.body.details).toMatchObject({ difference_seconds: 12 * HOUR })
    const { rows } = await ownerPool().query('SELECT count(*)::int AS n FROM roster_coverage_exception')
    expect(rows[0]?.n).toBe(0)
  })

  it('refuses the other direction too (24 → 12 + 0 loses hours)', async () => {
    const world = await seedWorld()
    const created = await request(world, coverDraft(world, { coverSeconds: 12 * HOUR }))
    expect(created.status, created.text).toBe(422)
  })

  it('refuses a window older than the past-dated limit', async () => {
    vi.stubEnv('COVERAGE_EXCEPTION_MAX_BACKDATE_DAYS', '10')
    const world = await seedWorld()
    const created = await request(world, coverDraft(world))
    expect(created.status, created.text).toBe(409)
    expect(created.body.code).toBe(DOMAIN_ERROR_CODES.CoverageExceptionTooOld)
  })

  it('the schema itself refuses an unbalanced header and a moved day', async () => {
    const world = await seedWorld()
    await expect(
      ownerPool().query(
        `INSERT INTO roster_coverage_exception
           (id, employment_contract_id, person_id, from_date, to_date, reason,
            baseline_seconds, proposed_seconds, baseline_hash, requested_by)
         VALUES ('RCE-X', $1, $2, '2026-05-09', '2026-05-10', 'x', 86400, 129600, 'h', 'u')`,
        [world.contractA, world.personA],
      ),
    ).rejects.toThrow(/roster_coverage_exception_balanced/)

    const row = await requestAndApprove(world, coverDraft(world))
    await expect(
      ownerPool().query(
        `UPDATE roster_coverage_exception_day SET seconds = 43200 WHERE coverage_exception_id = $1 AND date = $2`,
        [row.id, COVER],
      ),
    ).rejects.toThrow(/immutable/)
    await expect(
      ownerPool().query(`UPDATE roster_coverage_exception SET status = 'pending' WHERE id = $1`, [row.id]),
    ).rejects.toThrow(/cannot move/)
  })
})

// ------------------------------------------------- past-dated: classification and payroll

describe('a past-dated exception corrects classification and payroll', () => {
  it('turns 12 h basic + 12 h overtime + an absence into 24 h basic and a rest day — payroll at full salary', async () => {
    const world = await seedWorld()
    const records = await seedMayAttendance(world)
    await classifyMay(world)

    const coverBefore = await dayRow(records.get(COVER)!)
    expect(coverBefore).toMatchObject({ basic_seconds: 12 * HOUR, overtime_seconds: 12 * HOUR, roster_seconds: 12 * HOUR })
    const before = await payrollView(world.contractA)
    expect(before).toEqual({ basic: 180 * HOUR, overtime: 12 * HOUR, required: 192 * HOUR })
    expect(priceShifts(before), 'without the exception the rest day costs him 12 h of basic').not.toMatch(/^600(\.0+)?$/)

    const row = await requestAndApprove(world, coverDraft(world))
    expect(row.status).toBe('approved')

    // The approval drained the refresh queue on its own transaction: classification reran.
    const coverAfter = await dayRow(records.get(COVER)!)
    expect(coverAfter).toMatchObject({
      basic_seconds: 24 * HOUR,
      overtime_seconds: 0,
      roster_seconds: 24 * HOUR,
      roster_day_kind: 'work',
    })
    const restDay = (await roster(world.contractA, REST, REST)).get(REST)
    expect(restDay?.day_kind, 'the compensating rest is a rest day, not an absence').toBe('rest')

    const after = await payrollView(world.contractA)
    expect(after).toEqual({ basic: 192 * HOUR, overtime: 0, required: 192 * HOUR })
    expect(priceShifts(after), 'basic = المطلوب: the full salary, no overtime line').toMatch(/^600(\.0+)?$/)

    // Punch evidence is untouched.
    const { rows } = await ownerPool().query<{ payable_seconds: number }>(
      'SELECT payable_seconds FROM attendance_record WHERE id = $1',
      [records.get(COVER)],
    )
    expect(rows[0]?.payable_seconds).toBe(24 * HOUR)
  })

  it('revoking an approved exception restores the rotation and the original classification', async () => {
    const world = await seedWorld()
    const records = await seedMayAttendance(world)
    await classifyMay(world)
    const row = await requestAndApprove(world, coverDraft(world))

    const revoked = await world.approver.agent
      .post(`/api/coverage-exceptions/${row.id}/revoke`)
      .send({ reason: 'سُجّل خطأً' })
    expect(revoked.status, revoked.text).toBe(201)
    expect((revoked.body as CoverageExceptionRow).status).toBe('revoked')
    const back = await roster(world.contractA, COVER, REST)
    expect(back.get(COVER)).toMatchObject({ source: 'segment', required_seconds: 12 * HOUR })
    expect(back.get(REST)).toMatchObject({ source: 'segment', required_seconds: 12 * HOUR })
    expect(await dayRow(records.get(COVER)!)).toMatchObject({ basic_seconds: 12 * HOUR, overtime_seconds: 12 * HOUR })
  })
})

// ------------------------------------------------------------------- pairing windows

describe('pairing reads the same effective roster', () => {
  it('gives the cover day a 24-hour window and the compensating rest none', async () => {
    const world = await seedWorld()
    const before = await rosterShiftWindowsFor([world.personA], COVER, REST)
    expect(before.get(world.personA)?.get(COVER)).toEqual({ windowStart: '06:00:00', windowEnd: '18:00:00', crossesMidnight: false })
    expect(before.get(world.personA)?.get(REST)).toBeDefined()

    await requestAndApprove(world, coverDraft(world))
    const after = await rosterShiftWindowsFor([world.personA], COVER, REST)
    expect(after.get(world.personA)?.get(COVER)).toEqual({ windowStart: '06:00:00', windowEnd: '06:00:00', crossesMidnight: true })
    expect(after.get(world.personA)?.get(REST), 'a rest day has no expected shift').toBeUndefined()
  })

  it('does not flag a 24-hour span the approved roster expects, and still flags it without one', () => {
    const punch = (id: string, at: string, state: 'check_in' | 'check_out'): StreamPunch => ({
      id,
      punchedAt: at,
      punchState: state,
      personId: 'P-A',
      rawBadge: 'B',
      deviceSerial: 'D',
      sourceRowNo: null,
      cleaningState: 'kept',
    })
    // 06:00 Amman on the 9th → 06:10 Amman on the 10th.
    const stream = [punch('in', '2026-05-09T03:00:00.000Z', 'check_in'), punch('out', '2026-05-10T03:10:00.000Z', 'check_out')]
    const window24: RosterShiftWindow = { windowStart: '06:00:00', windowEnd: '06:00:00', crossesMidnight: true }
    const window12: RosterShiftWindow = { windowStart: '06:00:00', windowEnd: '18:00:00', crossesMidnight: false }

    const covered = runPairingMachine(stream, 'oldest_plausible', 20, 20, () => window24)
    expect(covered.shifts).toHaveLength(1)
    expect(covered.shifts[0]?.durationSeconds).toBe(24 * HOUR + 600)
    expect(covered.shifts[0]?.over20h, 'the approved 24-hour window vouches for the span').toBe(false)

    expect(runPairingMachine(stream, 'oldest_plausible', 20, 20, () => window12).shifts[0]?.over20h).toBe(true)
    expect(runPairingMachine(stream, 'oldest_plausible', 20, 20).shifts[0]?.over20h).toBe(true)
  })
})

// --------------------------------------------------------------- precedence

describe('precedence: coverage exception, then transition day, then segment', () => {
  it('outranks a flip transition day on the same date and records it as the baseline', async () => {
    const world = await seedWorld()
    const flip = await seedFlipEventFixture({
      effectiveFrom: LATER_WORK_DAY,
      scopeRef: world.contractA,
      newPatternId: world.patternId,
    })
    await seedTransitionDayOverrideFixture({
      employmentContractId: world.contractA,
      date: LATER_WORK_DAY,
      seconds: 12 * HOUR,
      outgoingPatternId: world.patternId,
      incomingPatternId: world.patternId,
      outgoingSeconds: 6 * HOUR,
      incomingSeconds: 6 * HOUR,
      flipEventId: flip.id,
    })
    expect((await roster(world.contractA, LATER_WORK_DAY, LATER_WORK_DAY)).get(LATER_WORK_DAY)?.source).toBe('override')

    const row = await requestAndApprove(world, {
      employment_contract_id: world.contractA,
      days: [
        { date: LATER_WORK_DAY, day_kind: 'work', seconds: 24 * HOUR },
        { date: '2026-05-14', day_kind: 'rest', seconds: 0 },
      ],
    })
    expect(row.days[0]?.baseline_source).toBe('override')
    const after = await roster(world.contractA, LATER_WORK_DAY, '2026-05-14')
    expect(after.get(LATER_WORK_DAY)).toMatchObject({ source: 'coverage_exception', required_seconds: 24 * HOUR })
    expect(after.get('2026-05-14')).toMatchObject({ source: 'coverage_exception', day_kind: 'rest' })
  })
})

// ------------------------------------------------------------- closed periods

describe('closed periods keep their protection', () => {
  it('refuses a request into a closed month, and a direct assignment edit there too', async () => {
    const world = await seedWorld()
    await ownerPool().query(
      `INSERT INTO accounting_period (id, department_id, year_month, status, approved_by, closed_at)
       VALUES ('AP-COVX-MAY', $1, '2026-05', 'closed', $2, now())`,
      [world.departmentId, world.approver.userAccountId],
    )
    const preview = await world.requester.agent.post('/api/coverage-exceptions/preview').send(coverDraft(world))
    expect((preview.body as CoverageExceptionPreview).issues.map((i) => i.code)).toContain('period_closed')

    const created = await request(world, coverDraft(world))
    expect(created.status, created.text).toBe(409)
    expect(created.body.code).toBe(DOMAIN_ERROR_CODES.PeriodClosed)

    const put = await world.requester.agent.put('/api/assignments').send({
      employment_contract_id: world.contractA,
      department_id: world.departmentId,
      roster_pattern_id: world.otherPatternId,
      valid_from: '2026-05-20',
      valid_to: null,
      reason: 'إسناد داخل شهر مقفل',
    })
    expect(put.status, put.text).toBe(409)
    expect(put.body.code).toBe(DOMAIN_ERROR_CODES.PeriodClosed)
  })

  it('a proposed month blocks coverage-exception creation with PeriodProposed and no row', async () => {
    const world = await seedWorld()
    await seedAccountingPeriodFixture({
      departmentId: world.departmentId,
      yearMonth: PERIOD,
      status: 'proposed',
    })
    const { rows: beforeExceptions } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM roster_coverage_exception WHERE employment_contract_id = $1`,
      [world.contractA],
    )
    const created = await request(world, coverDraft(world))
    expect(created.status, created.text).toBe(409)
    expect(created.body.code).toBe(DOMAIN_ERROR_CODES.PeriodProposed)
    const { rows: afterExceptions } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM roster_coverage_exception WHERE employment_contract_id = $1`,
      [world.contractA],
    )
    expect(afterExceptions[0]?.n).toBe(beforeExceptions[0]?.n)
  })

  it('a proposed month blocks a roster-changing assignment with PeriodProposed and no segment', async () => {
    const world = await seedWorld()
    await seedAccountingPeriodFixture({
      departmentId: world.departmentId,
      yearMonth: PERIOD,
      status: 'proposed',
    })
    const { rows: before } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM pattern_assignment WHERE employment_contract_id = $1`,
      [world.contractA],
    )

    const put = await world.requester.agent.put('/api/assignments').send({
      employment_contract_id: world.contractA,
      department_id: world.departmentId,
      roster_pattern_id: world.otherPatternId,
      valid_from: '2026-05-20',
      valid_to: null,
      reason: 'إسناد داخل شهر مقترح للإقفال',
    })
    expect(put.status, put.text).toBe(409)
    expect(put.body.code).toBe(DOMAIN_ERROR_CODES.PeriodProposed)
    const { rows: after } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM pattern_assignment WHERE employment_contract_id = $1`,
      [world.contractA],
    )
    expect(after[0]?.n).toBe(before[0]?.n)
  })
})

// ---------------------------------------------------------- approval and audit

describe('request → approve, by two different people, with a trail', () => {
  it('refuses the requester approving (or rejecting) his own request', async () => {
    const world = await seedWorld()
    const created = await request(world, coverDraft(world))
    const id = (created.body as CoverageExceptionRow).id
    const self = await world.requester.agent.post(`/api/coverage-exceptions/${id}/approve`).send({})
    expect(self.status, self.text).toBe(409)
    expect(self.body.code).toBe(DOMAIN_ERROR_CODES.SegregationOfDuties)
    const selfReject = await world.requester.agent.post(`/api/coverage-exceptions/${id}/reject`).send({ reason: 'طلبي أنا — لا يجوز' })
    expect(selfReject.status).toBe(409)
    const again = await world.approver.agent.post(`/api/coverage-exceptions/${id}/approve`).send({})
    expect(again.status, again.text).toBe(201)
    const twice = await world.approver.agent.post(`/api/coverage-exceptions/${id}/approve`).send({})
    expect(twice.status).toBe(409)
    expect(twice.body.code).toBe(DOMAIN_ERROR_CODES.CoverageExceptionState)
  })

  it('records requester, approver, reason, the absent colleague and every before/after day, audited', async () => {
    const world = await seedWorld()
    const row = await requestAndApprove(world, coverDraft(world))
    const read = await world.requester.agent.get(`/api/coverage-exceptions/${row.id}`)
    expect(read.status, read.text).toBe(200)
    const body = read.body as CoverageExceptionRow
    expect(body).toMatchObject({
      status: 'approved',
      requested_by: world.requester.userAccountId,
      decided_by: world.approver.userAccountId,
      reason: 'تغطية زميل غائب',
      decision_note: 'موافق',
      employment_contract_id: world.contractA,
      absent_employment_contract_id: world.contractB,
      covered_shift_type_id: world.morningShiftId,
      covered_position: 'مشغل وحدة التعبئة',
      baseline_seconds: 24 * HOUR,
      proposed_seconds: 24 * HOUR,
    })
    expect(body.requested_at).toBeTruthy()
    expect(body.decided_at).toBeTruthy()
    expect(body.days.map((d) => [d.date, d.baseline_day_kind, d.baseline_seconds, d.day_kind, d.seconds])).toEqual([
      [COVER, 'work', 12 * HOUR, 'work', 24 * HOUR],
      [REST, 'work', 12 * HOUR, 'rest', 0],
    ])

    const { rows } = await ownerPool().query<{ action: string; actor_id: string; reason: string | null }>(
      `SELECT action, actor_id, reason FROM audit_event
        WHERE entity_type = 'roster_coverage_exception' AND entity_id = $1 ORDER BY at`,
      [row.id],
    )
    expect(rows.map((r) => [r.action, r.actor_id])).toEqual([
      ['create', world.requester.userAccountId],
      ['update', world.approver.userAccountId],
    ])
    expect(rows[0]?.reason).toBe('تغطية زميل غائب')

    const list = await world.approver.agent.get('/api/coverage-exceptions').query({ status: 'approved', period: PERIOD })
    expect(list.status, list.text).toBe(200)
    expect((list.body as { rows: CoverageExceptionRow[] }).rows.map((r) => r.id)).toEqual([row.id])
  })
})

// ------------------------------------------------ governance of the other roster writers

describe('the other roster writers cannot move the ground under an exception', () => {
  it('refuses an assignment edit and a flip over an approved exception window', async () => {
    const world = await seedWorld()
    // A future exception: 10 June (W) covered, 11 June (W) the rest.
    await requestAndApprove(world, {
      employment_contract_id: world.contractA,
      days: [
        { date: '2026-06-10', day_kind: 'work', seconds: 24 * HOUR },
        { date: '2026-06-11', day_kind: 'rest', seconds: 0 },
      ],
    })
    const put = await world.requester.agent.put('/api/assignments').send({
      employment_contract_id: world.contractA,
      department_id: world.departmentId,
      roster_pattern_id: world.otherPatternId,
      valid_from: '2026-06-08',
      valid_to: null,
      reason: 'إسناد جديد',
    })
    expect(put.status, put.text).toBe(409)
    expect(put.body.code).toBe(DOMAIN_ERROR_CODES.CoverageExceptionOverlap)

    const flip = await world.approver.agent.post('/api/flips?preview=true').send({
      scope_kind: 'contract',
      scope_ref: world.contractA,
      effective_from: '2026-06-08',
      new_pattern_id: world.otherPatternId,
      reason: 'قلب دائم',
    })
    expect(flip.status, flip.text).toBe(409)
    expect(flip.body.code).toBe(DOMAIN_ERROR_CODES.CoverageExceptionOverlap)

    const afterWindow = await world.requester.agent.put('/api/assignments').send({
      employment_contract_id: world.contractA,
      department_id: world.departmentId,
      roster_pattern_id: world.otherPatternId,
      valid_from: '2026-06-20',
      valid_to: null,
      reason: 'إسناد بعد انتهاء الاستثناء',
    })
    expect(afterWindow.status, afterWindow.text).toBe(200)
  })

  it('refuses a second overlapping request', async () => {
    const world = await seedWorld()
    const first = await request(world, coverDraft(world))
    expect(first.status).toBe(201)
    const second = await request(world, coverDraft(world))
    expect(second.status, second.text).toBe(409)
    expect(second.body.code).toBe(DOMAIN_ERROR_CODES.CoverageExceptionOverlap)
  })
})

// ------------------------------------------------ approved days reopen through the instance engine

describe('roster changes on an approved attendance day (PD-658 / PD-650)', () => {
  it('supersedes the completed cycle and starts a preparer cycle after the roster exception is approved', async () => {
    const world = await seedWorld()
    await seedAttendanceRecordFixture({
      employmentContractId: world.contractA,
      departmentId: world.departmentId,
      entryDate: COVER,
      payableSeconds: 12 * HOUR,
    })
    await seedAttendanceRuleLayer()
    await ownerPool().query(
      `UPDATE rule_set SET effective_from = '2026-01-01' WHERE kind = 'system' AND status = 'active'`,
    )
    await createClassificationRunner().run(
      { scope: 'department', ref: world.departmentId, period: PERIOD },
      CTX,
    )
    await completeDepartmentDaysFixture({ departmentId: world.departmentId, yearMonth: PERIOD })

    const { rows: sheetRows } = await ownerPool().query<{ id: string }>(
      'SELECT id FROM daily_sheet WHERE department_id = $1 AND sheet_date = $2::date',
      [world.departmentId, COVER],
    )
    const sheetId = sheetRows[0]?.id
    if (!sheetId) throw new Error('PD-658/PD-650: approved roster-change sheet was not created')
    const { rows: before } = await ownerPool().query<{ cycle: number; state: string; approved_fingerprint: string | null }>(
      'SELECT cycle, state, approved_fingerprint FROM approval_instance WHERE daily_sheet_id = $1 ORDER BY cycle',
      [sheetId],
    )
    expect(before).toHaveLength(1)
    expect(before[0]).toMatchObject({ cycle: 1, state: 'completed' })
    expect(before[0]?.approved_fingerprint).toMatch(/^v2:[a-f0-9]{64}$/)

    await requestAndApprove(world, coverDraft(world))

    const { rows: after } = await ownerPool().query<{
      cycle: number
      state: string
      current_station_id: string | null
      approved_fingerprint: string | null
    }>(
      'SELECT cycle, state, current_station_id, approved_fingerprint FROM approval_instance WHERE daily_sheet_id = $1 ORDER BY cycle',
      [sheetId],
    )
    expect(after).toHaveLength(2)
    expect(after[0]).toMatchObject({ cycle: 1, state: 'superseded', current_station_id: null })
    expect(after[1]).toMatchObject({ cycle: 2, state: 'returned' })
    expect(after[1]?.current_station_id).not.toBeNull()
    expect(after[1]?.approved_fingerprint).toBeNull()
    const { rows: reopenActions } = await ownerPool().query<{ n: number }>(
      `SELECT count(*)::int AS n FROM approval_action
        WHERE instance_id = (SELECT id FROM approval_instance WHERE daily_sheet_id = $1 AND cycle = 2)
          AND decision = 'reopen'`,
      [sheetId],
    )
    expect(reopenActions[0]?.n, 'approved roster changes reopen via the workflow engine').toBe(1)
  })
})

// ------------------------------------------- the roster moves under an exception

async function declareHoliday(agent: Agent, date: string): Promise<void> {
  const calendar = await seedHolidayFixture({ dates: [] })
  const response = await agent.post('/api/holidays').send({
    calendar_id: calendar.calendarId,
    date,
    name_ar: 'عطلة رسمية طارئة',
    block_id: null,
    length_days: 1,
    day_index: 1,
  })
  expect(response.status, response.text).toBe(201)
}

describe('a public holiday declared after the exception invalidates it — never silently', () => {
  it('invalidates an APPROVED exception: the roster reverts, the holiday shows, classification reruns', async () => {
    const world = await seedWorld()
    const records = await seedMayAttendance(world)
    await classifyMay(world)
    const row = await requestAndApprove(world, coverDraft(world))
    expect(await dayRow(records.get(COVER)!)).toMatchObject({ basic_seconds: 24 * HOUR, overtime_seconds: 0 })

    await declareHoliday(world.approver.agent, REST)

    const read = await world.requester.agent.get(`/api/coverage-exceptions/${row.id}`)
    const body = read.body as CoverageExceptionRow
    expect(body.status).toBe('invalidated')
    expect(body.invalidated_at).toBeTruthy()
    expect(body.invalidation_reason, 'names the changed date, in Arabic').toMatch(new RegExp(`${REST}.*عطلة رسمية`))

    const after = await roster(world.contractA, COVER, REST)
    expect(after.get(COVER)).toMatchObject({ source: 'segment', required_seconds: 12 * HOUR })
    expect(after.get(REST)).toMatchObject({ source: 'segment', day_kind: 'public_holiday' })
    expect(
      await dayRow(records.get(COVER)!),
      'the cover day is judged against the real roster again in the same transaction',
    ).toMatchObject({ basic_seconds: 12 * HOUR, overtime_seconds: 12 * HOUR })

    const { rows } = await ownerPool().query<{ reason: string }>(
      `SELECT reason FROM audit_event WHERE entity_type = 'roster_coverage_exception' AND entity_id = $1
        ORDER BY at DESC LIMIT 1`,
      [row.id],
    )
    expect(rows[0]?.reason).toMatch(/أُبطل الاستثناء/)
  })

  it('invalidates a PENDING request, which can then no longer be approved', async () => {
    const world = await seedWorld()
    const created = await request(world, coverDraft(world))
    const id = (created.body as CoverageExceptionRow).id
    await declareHoliday(world.approver.agent, COVER)
    const approveAttempt = await approve(world, id)
    expect(approveAttempt.status, approveAttempt.text).toBe(409)
    expect(approveAttempt.body.code).toBe(DOMAIN_ERROR_CODES.CoverageExceptionState)
    const read = await world.requester.agent.get(`/api/coverage-exceptions/${id}`)
    expect((read.body as CoverageExceptionRow).status).toBe('invalidated')
  })

  it('leaves an exception alone when the change is outside its window', async () => {
    const world = await seedWorld()
    const row = await requestAndApprove(world, coverDraft(world))
    await declareHoliday(world.approver.agent, '2026-05-21')
    const read = await world.requester.agent.get(`/api/coverage-exceptions/${row.id}`)
    expect((read.body as CoverageExceptionRow).status).toBe('approved')
  })

  it('refuses a window that already contains a public holiday, with the business reason', async () => {
    const world = await seedWorld()
    await declareHoliday(world.approver.agent, REST)
    const created = await request(world, coverDraft(world))
    expect(created.status, created.text).toBe(422)
    expect(created.body.code).toBe(DOMAIN_ERROR_CODES.CoverageExceptionNotApplicable)
    expect(created.body.message_ar).toMatch(/عطلة رسمية/)
  })
})

// ------------------------------------------------ a cycle-backed roster (0735)

describe('on a cycle-backed assignment (0735 cache)', () => {
  it('fills the cycle cache for the window before proving the balance — an uncached date is not «no roster»', async () => {
    const world = await seedWorld()
    const cycle = await world.approver.agent.post('/api/cycles').send({
      scope_site_id: world.siteId,
      scope_department_id: null,
      code: 'COVX-CYC',
      name_ar: 'دورة يومان عمل يومان راحة',
      name_en: null,
      cycle_length_days: 4,
      boundary_day: null,
      anchor_date: '2026-05-01',
      shift_sequence: [
        { shift_type_id: world.morningShiftId, days: 2 },
        { shift_type_id: null, days: 2 },
      ],
      transition_day_rule: 'split_at_handover',
    })
    expect(cycle.status, cycle.text).toBe(201)
    const generated = await world.approver.agent.post(`/api/cycles/${cycle.body.id}/generate`).send({
      from: '2026-05-01', to: '2026-05-31', period_kind: 'monthly_slice', crew_offsets: [0], pattern_codes: ['COVX-C'],
    })
    expect(generated.status, generated.text).toBeLessThan(300)
    const contract = world.contractB // the colleague's contract, moved onto the cycle from 1 July
    const put = await world.approver.agent.put('/api/assignments').send({
      employment_contract_id: contract,
      department_id: world.departmentId,
      roster_pattern_id: generated.body.patterns[0].roster_pattern_id,
      valid_from: '2026-07-01',
      valid_to: null,
      reason: 'إلى الدورة',
    })
    expect(put.status, put.text).toBeLessThan(300)
    const { rows } = await ownerPool().query<{ roster_pattern_id: string }>(
      `SELECT roster_pattern_id FROM pattern_assignment WHERE employment_contract_id = $1 AND valid_from = '2026-07-01'`,
      [contract],
    )
    // Simulate a window the cache has not reached (the owner may delete a cache row; the app may not).
    await ownerPool().query(
      `DELETE FROM pattern_day WHERE roster_pattern_id = $1 AND date BETWEEN '2026-08-01' AND '2026-08-31'`,
      [rows[0]!.roster_pattern_id],
    )

    // 1 Aug is day 92 of the cycle from 1 May → work; 2 Aug work; 3 Aug rest.
    const propose = await world.requester.agent.post('/api/coverage-exceptions/propose').send({
      employment_contract_id: contract,
      cover_date: '2026-08-01',
    })
    expect(propose.status, propose.text).toBe(201)
    const preview = propose.body as CoverageExceptionPreview
    expect(preview.issues, JSON.stringify(preview.issues)).toEqual([])
    expect(preview.compensating_rest_date).toBe('2026-08-02')
    // 1 Aug opens a block: the generator's boundary half-day (6 h). The cover day carries its
    // own 6 h plus the rest day's 12 h — balanced either way.
    const [cover, rest] = preview.days
    expect(cover?.baseline.day_kind).toBe('work')
    expect(rest?.baseline).toMatchObject({ day_kind: 'work', seconds: 12 * HOUR })
    expect(cover?.proposed.seconds).toBe((cover?.baseline.seconds ?? 0) + 12 * HOUR)
    expect(rest?.proposed).toMatchObject({ day_kind: 'rest', seconds: 0 })
    expect(preview.balanced).toBe(true)
  })
})

/**
 * WS-D / PD-673 §13 (R-12): the 24-HOUR COVERAGE DAY, end to end.
 *
 * ## Why this file and not the inout gate
 * The claim is not «a 24 h capture can be typed» — `gates/inout/twenty-four-hour.spec.ts`
 * proves that on a plain world. The claim is that the long-span checks STAND DOWN on a day the
 * roster itself says is a full day, and the only thing that says so is an APPROVED coverage
 * exception with its own 06:00 → 06:00 window. That is why this world — which already builds,
 * requests and approves the real exception — is the fixture the witness has to stand on.
 *
 * ## The suppression
 * `over_20h_span` and `over_16h_person_day` are raised against a 24 h day unless the roster
 * window covering it is itself 24 h (`hasFullDayWindowFor`). A full-day cover IS that case, so
 * the honest assertion is on the thing those checks READ: the effective roster on the cover day
 * is a 24 h window sourced from the exception. Asserting «no queue item appeared» without
 * running the worker that raises queue items would be asserting that nothing happened, which is
 * not the same claim.
 */
describe('WS-D · R-12 — a 24 h coverage day captures as 24 h, and the long-span checks stand down', () => {
  it('an approved 24 h coverage exception gives the day a 06:00→06:00 window, and a 24 h capture is accepted on it', async () => {
    const world = await seedWorld()
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'WSR12CAP' })
    await seedAttendanceRuleLayer()

    const approved = await requestAndApprove(world, coverDraft(world))
    expect(approved.status, 'the cover is approved — this is what gives the day its 24 h window').toBe('approved')

    // THE PRECONDITION OF EVERY LONG-SPAN SUPPRESSION, asserted on the roster itself rather
    // than on the absence of a queue item.
    const days = await roster(world.contractA, COVER, COVER)
    expect(
      days.get(COVER),
      'the cover day reads as a 24 h work day sourced from the exception — this window is ' +
        'exactly what `hasFullDayWindowFor` looks for when it stands `over_20h_span` down',
    ).toMatchObject({ source: 'coverage_exception', day_kind: 'work', required_seconds: 24 * HOUR })

    // The capture. 06:00 → 06:00 is equal clocks, so R1 requires the flag: the server must not
    // guess between a zero-length claim and a full day of pay.
    const capture = await world.requester.agent.post('/api/attendance/manual').send({
      contract_id: world.contractA,
      entry_date: COVER,
      segments: [{ in_at: '06:00', out_at: '06:00', ends_next_day: true }],
      reason_code_id: reasonCodeId,
      note: 'تغطية يوم كامل',
    })
    expect(
      capture.status,
      `PD-673 §13 / R-12 — a 06:00→06:00 coverage day is a full day of attendance, and it is ` +
        `expressible (${capture.text})`,
    ).toBe(201)

    const { rows } = await ownerPool().query<{ device_seconds: number; payable_seconds: number }>(
      `SELECT device_seconds, payable_seconds FROM attendance_record
        WHERE employment_contract_id = $1 AND entry_date = $2::date`,
      [world.contractA, COVER],
    )
    expect(
      rows[0]?.device_seconds,
      'PD-673 §13 — the day holds the full 24 h (86 400 s) on the day that opened it',
    ).toBe(24 * HOUR)

    // ONE entry_date: the half after midnight belongs to the same coverage day, so nothing
    // spills onto 2026-05-10. This is the claim a 24 h shift is most often got wrong.
    const { rows: leaked } = await ownerPool().query<{ entry_date: string }>(
      `SELECT entry_date::text AS entry_date FROM attendance_record
        WHERE employment_contract_id = $1 AND entry_date = $2::date`,
      [world.contractA, REST],
    )
    expect(
      leaked,
      'PD-673 §13 — day_key is the in_at date, so the 00:00→06:00 half must NOT become a ' +
        'second record on the next date',
    ).toHaveLength(0)
  })

  it('R1: the same 06:00/06:00 without `ends_next_day` is refused — the server does not guess a day of pay', async () => {
    const world = await seedWorld()
    const reasonCodeId = await seedReasonCode({ domain: 'attendance_correction', code: 'WSR12NEG' })
    await requestAndApprove(world, coverDraft(world))

    const ambiguous = await world.requester.agent.post('/api/attendance/manual').send({
      contract_id: world.contractA,
      entry_date: COVER,
      segments: [{ in_at: '06:00', out_at: '06:00' }],
      reason_code_id: reasonCodeId,
    })
    expect(
      ambiguous.status,
      'R1 — equal clocks with no `ends_next_day` is a zero-length claim. Twenty-four hours of ' +
        'pay is not something the server infers from two clocks that happen to match',
    ).toBe(422)

    const { rows } = await ownerPool().query<{ count: number }>(
      `SELECT count(*)::int AS count FROM attendance_record
        WHERE employment_contract_id = $1 AND entry_date = $2::date`,
      [world.contractA, COVER],
    )
    expect(rows[0]?.count, 'a refused pair writes nothing').toBe(0)
  })
})
