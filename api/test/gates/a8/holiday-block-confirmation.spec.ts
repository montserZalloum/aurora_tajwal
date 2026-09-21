import type {
  CreateHolidayInput,
  ErrorEnvelope,
  HolidayCalendarRow,
  HolidayConfirmationResponse,
  HolidayImpact,
  HolidayRow,
} from '@tajwal/contracts'
import type { Agent } from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { seedContractFixture } from '../../fixtures/p1/index.js'
import {
  MAY,
  seedAssignmentFixture,
  seedHolidayFixture,
  seedOrgFixture,
  seedPatternFixture,
  seedShiftTypesFixture,
  weekdayMonth,
} from '../../fixtures/p2/index.js'
import {
  seedAccountingPeriodFixture,
  seedPayrollRuleLayer,
  seedPayrollRunFixture,
  seedPayslipFixture,
} from '../../fixtures/p5/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * A-8 (PD-482, migration 0610) — holiday confirmation at BLOCK level.
 *
 * ## What the case is about
 *
 * Confirmation is a GOVERNANCE fact — «the customer has delivered this calendar» — and it
 * belongs to the unit a person actually confirms: a holiday BLOCK (the rows sharing a
 * `block_id`, or the single row whose `block_id` IS NULL), never a whole year and never one
 * day of a multi-day Eid run. The calendar's status is DERIVED from its active blocks and
 * stored nowhere; only PAID payroll locks a holiday, and then the path is فروقات / a reopen.
 *
 * ## What it pins
 *
 *   · confirming writes `confirmed_at`/`confirmed_by` on EVERY member of the block, in one
 *     transaction, with ONE `audit_event` per row (`confirm`/`unconfirm`, before/after, actor);
 *   · a block already in the target state is skipped — no write, no audit row;
 *   · `confirmation_status` is derived: `unconfirmed` / `partial` / `confirmed`, and a
 *     calendar with no holidays is `unconfirmed` with `block_count = 0`;
 *   · an edit keeps the block's confirmation exactly as it is;
 *   · a SETTLED payslip in a block month (`payslip.status = 'settled'`, PD-374's only writer)
 *     locks the edit, the archive, the unconfirm AND the creation of a new date with 409
 *     `HolidayInPaidPayroll`, while an
 *     unpaid slip only warns (`tier: payroll_unpaid`) and confirming is never locked;
 *   · an archived block refuses both acts with 409 `ValidationFailed`.
 *
 * Every assertion is by HTTP through supertest; storage (`audit_event`, `holiday`,
 * `pattern_day`) is read back through `ownerPool()`. The holidays whose confirmation is under
 * test are seeded through the FIXTURE (a subject, never an outcome); where the impact ladder
 * is asserted the holiday is created through the real route so `pattern_day` is converted.
 */

// ------------------------------------------------------------------ golden numbers

const YEAR = 2026
/** ISO weekday of Friday — the rest day of the eight-hour patterns. */
const FRIDAY = 5

/** A Wednesday the eight-hour pattern works — the edit case's own date (PD-66's shape). */
const EDIT_DATE = '2026-07-15'

/** A Wednesday in May the eight-hour pattern works — the paid/unpaid case's date. */
const PAID_DATE = '2026-05-27'

/** Three blocks in one calendar: two single-day rows and one two-day run. */
const SINGLE_DATE = '2026-05-04'
const OTHER_SINGLE = '2026-05-11'
const SMALL_BLOCK = ['2026-05-25', '2026-05-26'] as const

const HOLIDAY_NAME_AR = 'عطلة رسمية — تأكيد الكتلة'

// --------------------------------------------------------------------- the harness

type CalendarListBody = { rows: HolidayCalendarRow[]; total_row_count: number }

type AuditRow = {
  action: string
  entity_type: string
  entity_id: string
  actor_id: string | null
  actor_role: string | null
  realm: string | null
  request_id: string | null
  before: { confirmed_at?: string | null } | null
  after: { confirmed_at?: string | null } | null
}

function holidayBody(calendarId: string, date: string, nameAr = HOLIDAY_NAME_AR): CreateHolidayInput {
  return {
    calendar_id: calendarId,
    date,
    name_ar: nameAr,
    block_id: null,
    length_days: 1,
    day_index: 1,
  }
}

async function confirmHolidays(
  agent: Agent,
  holidayIds: readonly string[],
): Promise<HolidayConfirmationResponse> {
  const response = await agent.post('/api/holidays/confirm').send({ holiday_ids: [...holidayIds] })
  expect(response.status, response.text).toBe(200)
  return response.body as HolidayConfirmationResponse
}

async function unconfirmHolidays(
  agent: Agent,
  holidayIds: readonly string[],
): Promise<HolidayConfirmationResponse> {
  const response = await agent.post('/api/holidays/unconfirm').send({ holiday_ids: [...holidayIds] })
  expect(response.status, response.text).toBe(200)
  return response.body as HolidayConfirmationResponse
}

async function getHoliday(agent: Agent, id: string): Promise<HolidayRow> {
  const response = await agent.get(`/api/holidays/${id}`)
  expect(response.status, response.text).toBe(200)
  return response.body as HolidayRow
}

async function getImpact(agent: Agent, id: string): Promise<HolidayImpact> {
  const response = await agent.get(`/api/holidays/${id}/impact`)
  expect(response.status, response.text).toBe(200)
  return response.body as HolidayImpact
}

async function calendarFor(agent: Agent, year: number): Promise<HolidayCalendarRow> {
  const response = await agent.get('/api/holiday-calendars').query({ year })
  expect(response.status, response.text).toBe(200)
  const body = response.body as CalendarListBody
  const row = body.rows.find((calendar) => calendar.year === year)
  if (!row) throw new Error(`no holiday calendar for ${year}`)
  return row
}

async function auditRowsFor(holidayIds: readonly string[]): Promise<AuditRow[]> {
  const { rows } = await ownerPool().query<AuditRow>(
    `SELECT action, entity_type, entity_id, actor_id, actor_role, realm, request_id, before, after
       FROM audit_event
      WHERE entity_type = 'holiday' AND entity_id = ANY($1::text[])
      ORDER BY at, id`,
    [[...holidayIds]],
  )
  return rows
}

async function holidayStorage(id: string): Promise<{ archived_at: string | null; confirmed_at: string | null }> {
  const { rows } = await ownerPool().query<{ archived_at: string | null; confirmed_at: string | null }>(
    `SELECT archived_at::text AS archived_at, confirmed_at::text AS confirmed_at
       FROM holiday WHERE id = $1`,
    [id],
  )
  const row = rows[0]
  if (!row) throw new Error(`holiday ${id} does not exist`)
  return row
}

/**
 * The three-block calendar: two single-day rows and one two-day run, all active. Confirmation
 * is asserted over the derived status, so the exact block shapes matter and are built here.
 */
async function seedThreeBlockCalendar(): Promise<{ calendarId: string; singles: string[]; block: string[] }> {
  const first = await seedHolidayFixture({ n: 1, dates: [SINGLE_DATE] })
  const second = await seedHolidayFixture({ n: 2, dates: [OTHER_SINGLE] })
  const third = await seedHolidayFixture({ n: 3, dates: [...SMALL_BLOCK] })
  return {
    calendarId: third.calendarId,
    singles: [first.holidayIds[0] as string, second.holidayIds[0] as string],
    block: third.holidayIds,
  }
}

/** A live eight-hour pattern covering `period`, an assignment on it, and an empty calendar. */
async function seedRosterAndEmptyCalendar(
  period: string,
  code: string,
): Promise<{
  calendarId: string
  patternId: string
  contractId: string
  personId: string
  departmentId: string
}> {
  const org = await seedOrgFixture()
  const shifts = await seedShiftTypesFixture({ siteId: org.siteId })
  const calendar = await seedHolidayFixture({ dates: [] })
  const pattern = await seedPatternFixture({
    siteId: org.siteId,
    departmentId: org.openDepartmentId,
    code,
    nameAr: `نمط ${code}`,
    days: weekdayMonth(period, { hours: 8, restWeekdays: [FRIDAY], shiftTypeId: shifts.officeId }),
  })
  const contract = await seedContractFixture({ siteId: org.siteId, departmentId: org.openDepartmentId })
  await seedAssignmentFixture({
    employmentContractId: contract.id,
    rosterPatternId: pattern.id,
    validFrom: `${period}-01`,
  })
  return {
    calendarId: calendar.calendarId,
    patternId: pattern.id,
    contractId: contract.id,
    personId: contract.personId,
    departmentId: org.openDepartmentId,
  }
}

// ------------------------------------------------------------------------ the specs

describe('A-8 · holiday confirmation at block level (PD-482)', () => {
  let app: TestApp
  let agent: Agent
  let userAccountId: string

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app?.close()
  })

  beforeEach(async () => {
    // Per TEST: `test/setup.ts` truncates in a `beforeEach`, and that takes the
    // `user_account` row `asStaff()` seeds with it.
    const session = await app.asStaff()
    agent = session.agent
    userAccountId = session.userAccountId
  })

  it('confirms ONE single-day holiday and audits it once, with the actor', async () => {
    const { holidayIds } = await seedHolidayFixture({ n: 1, dates: [SINGLE_DATE] })
    const id = holidayIds[0] as string

    const confirmed = await confirmHolidays(agent, [id])
    expect(confirmed.rows, 'a block of one returns its one row').toHaveLength(1)
    const row = confirmed.rows[0] as HolidayRow
    expect(row.id).toBe(id)
    expect(Number.isFinite(Date.parse(row.confirmed_at as string)), 'an instant').toBe(true)
    expect(row.confirmed_by, 'the caller is the confirmer').toBe(userAccountId)
    expect(row.confirmed_by_display_name, 'the human name rides along (names programme)').not.toBeNull()

    const fetched = await getHoliday(agent, id)
    expect(fetched.confirmed_at, 'GET agrees with the confirmation response').toBe(row.confirmed_at)
    expect(fetched.confirmed_by).toBe(userAccountId)

    const audits = await auditRowsFor([id])
    expect(audits, 'ONE audit_event for the one row of the block').toHaveLength(1)
    const audit = audits[0] as AuditRow
    expect(audit.entity_type).toBe('holiday')
    expect(audit.entity_id).toBe(id)
    expect(audit.action).toBe('confirm')
    expect(audit.before?.confirmed_at, 'before: the row was unconfirmed').toBeNull()
    expect(audit.after?.confirmed_at, 'after: the instant the block was confirmed').not.toBeNull()
    expect(audit.actor_id).toBe(userAccountId)
  })

  it('confirms MULTIPLE blocks in one call, including a multi-day block by ONE member id', async () => {
    const world = await seedThreeBlockCalendar()
    const allMembers = [...world.singles, ...world.block]
    expect(allMembers, 'two singles + a two-day run').toHaveLength(4)

    // ONE member id of the two-day block selects its whole block.
    const confirmed = await confirmHolidays(agent, [
      world.singles[0] as string,
      world.singles[1] as string,
      world.block[0] as string,
    ])
    expect(confirmed.rows.map((row) => row.id).toSorted(), 'every member of every selected block').toEqual(
      allMembers.toSorted(),
    )
    expect(
      confirmed.rows.every((row) => row.confirmed_at !== null),
      'every returned row is confirmed',
    ).toBe(true)

    expect((await auditRowsFor(allMembers)).length, 'one audit_event per member row, and no more').toBe(4)

    const calendar = await calendarFor(agent, YEAR)
    expect(calendar.confirmation_status, 'those were ALL the active blocks').toBe('confirmed')
    expect(calendar.block_count).toBe(3)
    expect(calendar.confirmed_block_count).toBe(3)
  })

  it('derives partial → confirmed → unconfirmed, and a calendar with no holidays is unconfirmed', async () => {
    const world = await seedThreeBlockCalendar()

    await confirmHolidays(agent, [world.singles[0] as string])
    const partial = await calendarFor(agent, YEAR)
    expect(partial.confirmation_status, 'one of three blocks confirmed').toBe('partial')
    expect(partial.block_count, 'three blocks: two singles and one two-day run').toBe(3)
    expect(partial.confirmed_block_count).toBe(1)

    await confirmHolidays(agent, [world.singles[1] as string, world.block[0] as string])
    const all = await calendarFor(agent, YEAR)
    expect(all.confirmation_status).toBe('confirmed')
    expect(all.confirmed_block_count).toBe(3)

    await unconfirmHolidays(agent, [...world.singles, ...world.block])
    const none = await calendarFor(agent, YEAR)
    expect(none.confirmation_status, 'nothing is confirmed any more').toBe('unconfirmed')
    expect(none.confirmed_block_count).toBe(0)

    // A calendar that never had a holiday: `unconfirmed` and ZERO blocks, not a division by
    // zero and not a 404 — the status is derived from an empty set.
    await seedHolidayFixture({ year: YEAR + 1, dates: [] })
    const empty = await calendarFor(agent, YEAR + 1)
    expect(empty.confirmation_status).toBe('unconfirmed')
    expect(empty.block_count, 'no blocks at all').toBe(0)
    expect(empty.confirmed_block_count).toBe(0)
    expect(empty.holiday_count).toBe(0)
  })

  it('unconfirms a block, clears both stamps on every member, and is idempotent', async () => {
    const { holidayIds } = await seedHolidayFixture({ dates: [...SMALL_BLOCK] })
    await confirmHolidays(agent, [holidayIds[0] as string])

    const unconfirmed = await unconfirmHolidays(agent, [holidayIds[1] as string])
    expect(unconfirmed.rows, 'both members of the block are returned').toHaveLength(2)
    for (const row of unconfirmed.rows) {
      expect(row.confirmed_at, 'both stamps clear together').toBeNull()
      expect(row.confirmed_by).toBeNull()
    }

    const audits = await auditRowsFor(holidayIds)
    const unconfirmAudits = audits.filter((audit) => audit.action === 'unconfirm')
    expect(unconfirmAudits, 'one audit_event per member row').toHaveLength(2)
    for (const audit of unconfirmAudits) {
      expect(audit.before?.confirmed_at, 'before: it was confirmed').not.toBeNull()
      expect(audit.after?.confirmed_at, 'after: cleared').toBeNull()
    }

    // Already unconfirmed → skipped: a 200 with no write and NO new audit row.
    const beforeCount = (await auditRowsFor(holidayIds)).length
    await unconfirmHolidays(agent, [holidayIds[0] as string])
    expect((await auditRowsFor(holidayIds)).length, 'an idempotent unconfirm audits nothing').toBe(beforeCount)
  })

  it('keeps the block confirmation through an edit — a rename moves the name and nothing else', async () => {
    const world = await seedRosterAndEmptyCalendar('2026-07', 'A8-EDIT')
    const created = await agent.post('/api/holidays').send(holidayBody(world.calendarId, EDIT_DATE))
    expect(created.status, created.text).toBe(201)
    const holidayId = (created.body as HolidayRow).id

    await confirmHolidays(agent, [holidayId])

    const impact = await getImpact(agent, holidayId)
    expect(impact.tier, 'a live pattern carries the converted day — warned, not locked').toBe('rosters')
    expect(impact.affected_pattern_count).toBeGreaterThanOrEqual(1)
    expect(impact.locked, 'rosters do not lock').toBe(false)

    const before = await getHoliday(agent, holidayId)
    const renamed = await agent
      .put(`/api/holidays/${holidayId}`)
      .send(holidayBody(world.calendarId, EDIT_DATE, 'عطلة رسمية — بعد التعديل'))
    expect(renamed.status, renamed.text).toBe(200)
    const after = renamed.body as HolidayRow
    expect(after.name_ar).toBe('عطلة رسمية — بعد التعديل')
    expect(after.confirmed_at, 'an edit does not touch the block confirmation (D7)').toBe(before.confirmed_at)
    expect(after.confirmed_by).toBe(before.confirmed_by)

    const { rows } = await ownerPool().query<{ day_kind: string }>(
      `SELECT day_kind FROM pattern_day WHERE roster_pattern_id = $1 AND date = $2::date`,
      [world.patternId, EDIT_DATE],
    )
    expect(rows[0]?.day_kind, 'the payroll effect is bound on create and untouched by a rename').toBe(
      'public_holiday',
    )
  })

  it('locks edit, archive and unconfirm on PAID payroll, and never locks confirm', async () => {
    await seedPayrollRuleLayer()
    const world = await seedRosterAndEmptyCalendar(MAY, 'A8-PAID')
    const created = await agent.post('/api/holidays').send(holidayBody(world.calendarId, PAID_DATE))
    expect(created.status, created.text).toBe(201)
    const holidayId = (created.body as HolidayRow).id
    await confirmHolidays(agent, [holidayId])

    const period = await seedAccountingPeriodFixture({ departmentId: world.departmentId, yearMonth: MAY })
    const run = await seedPayrollRunFixture({ accountingPeriodId: period.id, versionKind: 'audit' })
    await seedPayslipFixture({
      payrollRunId: run.id,
      personId: world.personId,
      contractId: world.contractId,
      periodRef: MAY,
      gross: '600.0000',
      deductions: '0.0000',
      net: '600.0000',
      status: 'settled',
    })

    const impact = await getImpact(agent, holidayId)
    expect(impact.tier, 'a SETTLED payslip in a block month').toBe('payroll_paid')
    expect(impact.locked, 'paid payroll is the only hard lock').toBe(true)
    expect(impact.paid_payslip_count).toBeGreaterThanOrEqual(1)
    expect(impact.paid_period_refs).toEqual([MAY])

    const edited = await agent
      .put(`/api/holidays/${holidayId}`)
      .send(holidayBody(world.calendarId, PAID_DATE, 'محاولة تعديل'))
    expect(edited.status, 'editing a paid holiday is refused').toBe(409)
    expect((edited.body as ErrorEnvelope).code).toBe('HolidayInPaidPayroll')
    expect(((edited.body as ErrorEnvelope).details as HolidayImpact).tier).toBe('payroll_paid')

    const archived = await agent.post(`/api/holidays/${holidayId}/archive`).send({})
    expect(archived.status, 'archiving a paid holiday is refused').toBe(409)
    expect((archived.body as ErrorEnvelope).code).toBe('HolidayInPaidPayroll')
    expect((await holidayStorage(holidayId)).archived_at, 'and nothing was archived').toBeNull()

    const unconfirmed = await agent
      .post('/api/holidays/unconfirm')
      .send({ holiday_ids: [holidayId] })
    expect(unconfirmed.status, 'unconfirming a paid holiday is refused').toBe(409)
    expect((unconfirmed.body as ErrorEnvelope).code).toBe('HolidayInPaidPayroll')
    expect((await holidayStorage(holidayId)).confirmed_at, 'and it stays confirmed').not.toBeNull()

    // Confirming is NEVER locked — it cannot undo money.
    const reConfirmed = await confirmHolidays(agent, [holidayId])
    expect(reConfirmed.rows[0]?.confirmed_at).not.toBeNull()
  })

  it('warns about UNPAID payroll (payroll_unpaid) and lets the edit through', async () => {
    await seedPayrollRuleLayer()
    const world = await seedRosterAndEmptyCalendar(MAY, 'A8-UNPAID')
    const created = await agent.post('/api/holidays').send(holidayBody(world.calendarId, PAID_DATE))
    expect(created.status, created.text).toBe(201)
    const holidayId = (created.body as HolidayRow).id
    await confirmHolidays(agent, [holidayId])

    const period = await seedAccountingPeriodFixture({ departmentId: world.departmentId, yearMonth: MAY })
    const run = await seedPayrollRunFixture({ accountingPeriodId: period.id, versionKind: 'audit' })
    await seedPayslipFixture({
      payrollRunId: run.id,
      personId: world.personId,
      contractId: world.contractId,
      periodRef: MAY,
      gross: '600.0000',
      deductions: '0.0000',
      net: '600.0000',
      status: 'computed',
    })

    const impact = await getImpact(agent, holidayId)
    expect(impact.tier).toBe('payroll_unpaid')
    expect(impact.locked, 'an unpaid slip is a number somebody will recompute').toBe(false)
    expect(impact.unpaid_payslip_count).toBeGreaterThanOrEqual(1)

    const edited = await agent
      .put(`/api/holidays/${holidayId}`)
      .send(holidayBody(world.calendarId, PAID_DATE, 'تعديل بعد راتب غير مدفوع'))
    expect(edited.status, edited.text).toBe(200)
    expect((edited.body as HolidayRow).name_ar).toBe('تعديل بعد راتب غير مدفوع')
  })

  it('refuses to CREATE a holiday on a date inside PAID payroll, and the form can ask first', async () => {
    // The same lock D6 puts on edit/archive/unconfirm, on the way IN: a holiday created
    // inside a month somebody was already paid for would convert that month's pattern days
    // and re-classify the days the money was computed from. The calendar is not where a
    // paid month gets corrected — فروقات / a reopen is.
    await seedPayrollRuleLayer()
    const world = await seedRosterAndEmptyCalendar(MAY, 'A8-CREATE-PAID')
    const period = await seedAccountingPeriodFixture({ departmentId: world.departmentId, yearMonth: MAY })
    const run = await seedPayrollRunFixture({ accountingPeriodId: period.id, versionKind: 'audit' })
    await seedPayslipFixture({
      payrollRunId: run.id,
      personId: world.personId,
      contractId: world.contractId,
      periodRef: MAY,
      gross: '600.0000',
      deductions: '0.0000',
      net: '600.0000',
      status: 'settled',
    })

    // The form's pre-check: the dates as a would-be block, no row exists yet. A block that
    // straddles into June is still locked because ONE of its months is paid.
    const preview = await agent.get(
      `/api/holidays/impact?calendar_id=${world.calendarId}&dates=${PAID_DATE},2026-05-28`,
    )
    expect(preview.status, preview.text).toBe(200)
    const previewImpact = preview.body as HolidayImpact
    expect(previewImpact.tier).toBe('payroll_paid')
    expect(previewImpact.locked).toBe(true)
    expect(previewImpact.dates).toEqual([PAID_DATE, '2026-05-28'])
    expect(previewImpact.holiday_ids, 'no row exists yet').toEqual([])
    expect(previewImpact.paid_period_refs).toEqual([MAY])

    const created = await agent.post('/api/holidays').send(holidayBody(world.calendarId, PAID_DATE))
    expect(created.status, 'creating into a paid month is refused').toBe(409)
    expect((created.body as ErrorEnvelope).code).toBe('HolidayInPaidPayroll')
    expect(((created.body as ErrorEnvelope).details as HolidayImpact).paid_period_refs).toEqual([MAY])
    const { rows } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM holiday WHERE calendar_id = $1 AND date = $2::date`,
      [world.calendarId, PAID_DATE],
    )
    expect(rows[0]?.n, 'and nothing was written').toBe('0')

    // A month nobody was paid for is not locked: June on the same calendar is created.
    const unpaidMonth = await agent.post('/api/holidays').send(holidayBody(world.calendarId, '2026-06-02'))
    expect(unpaidMonth.status, unpaidMonth.text).toBe(201)

    // An unknown calendar on the pre-check is a 404, and a malformed date list a 422.
    const unknown = await agent.get(`/api/holidays/impact?calendar_id=NOPE&dates=${PAID_DATE}`)
    expect(unknown.status).toBe(404)
    const malformed = await agent.get(`/api/holidays/impact?calendar_id=${world.calendarId}&dates=not-a-date`)
    expect(malformed.status).toBe(422)
  })

  it('unarchives an archived holiday — the only way back — restoring day_kind, audited as activate', async () => {
    // `holiday_one_per_date` is not partial: once a date is archived it cannot be re-created
    // either, so `POST /holidays/{id}/unarchive` (the job-title/client convention, same
    // permission, `activate` on the trail) is the single route back. The payroll effect
    // returns with the row, and the block's confirmation comes back as it was archived.
    const world = await seedRosterAndEmptyCalendar(MAY, 'A8-UNARCHIVE')
    const created = await agent.post('/api/holidays').send(holidayBody(world.calendarId, PAID_DATE))
    expect(created.status, created.text).toBe(201)
    const holidayId = (created.body as HolidayRow).id
    const confirmed = await confirmHolidays(agent, [holidayId])
    const confirmedAt = confirmed.rows[0]?.confirmed_at ?? null
    expect(confirmedAt).not.toBeNull()

    const dayKind = async (): Promise<string | undefined> => {
      const { rows } = await ownerPool().query<{ day_kind: string }>(
        `SELECT day_kind FROM pattern_day WHERE roster_pattern_id = $1 AND date = $2::date`,
        [world.patternId, PAID_DATE],
      )
      return rows[0]?.day_kind
    }

    const archived = await agent.post(`/api/holidays/${holidayId}/archive`).send({})
    expect(archived.status, archived.text).toBe(201)
    expect(await dayKind(), 'archival reverts the conversion').toBe('work')
    // The archived date cannot be re-created — which is why unarchive has to exist.
    const recreate = await agent.post('/api/holidays').send(holidayBody(world.calendarId, PAID_DATE))
    expect(recreate.status, 'holiday_one_per_date is not partial').toBe(409)

    const restored = await agent.post(`/api/holidays/${holidayId}/unarchive`).send({})
    expect(restored.status, restored.text).toBe(201)
    const row = restored.body as HolidayRow
    expect(row.archived_at).toBeNull()
    expect(row.confirmed_at, 'the confirmation comes back exactly as archived — no silent flip').toBe(confirmedAt)
    expect(await dayKind(), 'restoring re-converts the date').toBe('public_holiday')
    const activates = (await auditRowsFor([holidayId])).filter((audit) => audit.action === 'activate')
    expect(activates, 'one `activate` audit row, with the actor').toHaveLength(1)
    expect(activates[0]?.actor_id).toBe(userAccountId)

    // Idempotent: restoring a live row is a no-op, not a second conversion or a second audit row.
    const again = await agent.post(`/api/holidays/${holidayId}/unarchive`).send({})
    expect(again.status).toBe(201)
    expect((again.body as HolidayRow).archived_at).toBeNull()
    expect(await dayKind()).toBe('public_holiday')

    // And the calendar counts it again as an active block.
    expect((await calendarFor(agent, 2026)).confirmed_block_count).toBe(1)
  })

  it('refuses to unarchive a holiday into a month that has since been PAID', async () => {
    await seedPayrollRuleLayer()
    const world = await seedRosterAndEmptyCalendar(MAY, 'A8-UNARCHIVE-PAID')
    const created = await agent.post('/api/holidays').send(holidayBody(world.calendarId, PAID_DATE))
    expect(created.status, created.text).toBe(201)
    const holidayId = (created.body as HolidayRow).id
    expect((await agent.post(`/api/holidays/${holidayId}/archive`).send({})).status).toBe(201)

    const period = await seedAccountingPeriodFixture({ departmentId: world.departmentId, yearMonth: MAY })
    const run = await seedPayrollRunFixture({ accountingPeriodId: period.id, versionKind: 'audit' })
    await seedPayslipFixture({
      payrollRunId: run.id,
      personId: world.personId,
      contractId: world.contractId,
      periodRef: MAY,
      gross: '600.0000',
      deductions: '0.0000',
      net: '600.0000',
      status: 'settled',
    })

    const restored = await agent.post(`/api/holidays/${holidayId}/unarchive`).send({})
    expect(restored.status, 'restoring into a paid month re-converts what the money was computed from').toBe(409)
    expect((restored.body as ErrorEnvelope).code).toBe('HolidayInPaidPayroll')
    expect((await holidayStorage(holidayId)).archived_at, 'and it stays archived').not.toBeNull()
  })

  it('treats a multi-day block as ONE unit, whichever member id is passed', async () => {
    const { holidayIds } = await seedHolidayFixture()
    expect(holidayIds, 'the corpus six-day May block').toHaveLength(6)

    // Day 3's id selects the whole block.
    const confirmed = await confirmHolidays(agent, [holidayIds[2] as string])
    expect(confirmed.rows, 'all six members come back').toHaveLength(6)
    const instants = new Set(confirmed.rows.map((row) => row.confirmed_at))
    expect(instants.size, 'ONE transaction, so ONE instant across the block').toBe(1)
    expect([...instants][0]).not.toBeNull()

    const calendar = await calendarFor(agent, YEAR)
    expect(calendar.block_count, 'six days sharing one block id are ONE block').toBe(1)
    expect(calendar.confirmation_status).toBe('confirmed')

    // Day 6's id unconfirms the same block.
    await unconfirmHolidays(agent, [holidayIds[5] as string])
    const cleared = await auditRowsFor(holidayIds)
    expect(
      cleared.filter((audit) => audit.action === 'confirm').length,
      'six rows confirmed, one audit each',
    ).toBe(6)
    expect(
      cleared.filter((audit) => audit.action === 'unconfirm').length,
      'and six unconfirmed, one audit each',
    ).toBe(6)
    const { rows } = await ownerPool().query<{ count: string }>(
      `SELECT count(*)::text AS count FROM holiday
        WHERE id = ANY($1::text[]) AND confirmed_at IS NOT NULL`,
      [holidayIds],
    )
    expect(Number(rows[0]?.count ?? '0'), 'every member is NULL again').toBe(0)
  })

  it('carries the actor, role, realm and request id on the audit event', async () => {
    const { holidayIds } = await seedHolidayFixture({ n: 1, dates: [SINGLE_DATE] })
    await confirmHolidays(agent, [holidayIds[0] as string])

    const audits = await auditRowsFor([holidayIds[0] as string])
    const audit = audits[0] as AuditRow
    expect(audit.actor_id).toBe(userAccountId)
    expect(audit.actor_role, 'the role that performed the act').toBeTruthy()
    expect(audit.realm, 'a staff act').toBe('staff')
    expect(audit.request_id, 'the request that carried it').not.toBeNull()
    expect(audit.entity_type).toBe('holiday')
    expect(audit.action).toBe('confirm')
  })

  it('answers 404 for an unknown id and 422 for an empty body', async () => {
    const { holidayIds } = await seedHolidayFixture({ n: 1, dates: [SINGLE_DATE] })

    const missing = await agent.post('/api/holidays/confirm').send({ holiday_ids: ['nope'] })
    expect(missing.status, missing.text).toBe(404)
    expect((missing.body as ErrorEnvelope).code).toBe('NotFoundException')

    const empty = await agent.post('/api/holidays/confirm').send({ holiday_ids: [] })
    expect(empty.status, 'the schema refuses an empty selection').toBe(422)
    expect((empty.body as ErrorEnvelope).code).toBe('ValidationFailed')

    // And an archived block refuses BOTH acts — a block that left the editable calendar.
    await agent.post(`/api/holidays/${holidayIds[0] as string}/archive`).send({})
    const confirmArchived = await agent
      .post('/api/holidays/confirm')
      .send({ holiday_ids: [holidayIds[0] as string] })
    expect(confirmArchived.status, confirmArchived.text).toBe(409)
    expect((confirmArchived.body as ErrorEnvelope).code).toBe('ValidationFailed')
    const unconfirmArchived = await agent
      .post('/api/holidays/unconfirm')
      .send({ holiday_ids: [holidayIds[0] as string] })
    expect(unconfirmArchived.status).toBe(409)
    expect((unconfirmArchived.body as ErrorEnvelope).code).toBe('ValidationFailed')
  })
})
